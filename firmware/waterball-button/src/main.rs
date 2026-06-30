//! Water Ball — ESP32 button board firmware (Rust, esp-idf + NimBLE).
//!
//! One push button per board. Over BLE it reports button events to the app and
//! tracks its own side's score so the game survives the phone disconnecting.
//!
//! BLE layout (must match app/src/ble.js):
//!   Service  5f1d0001-7c9e-4b1a-9b3a-1c2d3e4f5a60
//!     EVENT  5f1d0002-... (NOTIFY)       board -> app: [1]=short press (point), [2]=long press (deduct)
//!     SCORE  5f1d0003-... (READ + WRITE) [thisSideScore, opponentScore, status]
//!       WRITE  app -> board: the app pushes the authoritative score + status.
//!       READ   app -> board: on reconnect the app reads byte 0 (this side's
//!              score) and treats the board as the source of truth.
//!       status: 0 playing, 1 overtime, 2 match over, 3 game over, 4 final leg.
//!     STATS  5f1d0004-... (READ + NOTIFY) board -> app: diagnostics, see STATS layout below.
//!
//! Diagnostics & graceful failure: button events are buffered in a bounded queue
//! and sent at most one per 10 ms tick, so mashing the button can't flood NimBLE
//! (which would otherwise drop the link). Every notify result is checked, and a
//! running tally — plus the *reason code of the last disconnect*, free heap,
//! uptime, RSSI and connection count — is published on the STATS characteristic
//! so the app can SEE why a link dropped instead of guessing.
//!
//! Score memory: this side's score is saved to NVS (flash) on disconnect and
//! while the phone is away (not on every write — a flash write per point stalls
//! the BLE host). The onboard LED blinks on match/game over.
//!
//! Flash two boards. Change BOARD_NAME to "WaterBall-B" on the second one so you
//! can tell them apart in the device chooser (the app maps whichever you pick to
//! Team A / Team B at connect time).
//!
//! STATS characteristic layout (22 bytes, little-endian):
//!   [0..2)   u16  events_generated   button events detected (wraps)
//!   [2..4)   u16  notify_ok          successful event notifications (wraps)
//!   [4..6)   u16  notify_fail        notifications that failed = congestion (wraps)
//!   [6..8)   u16  events_dropped     events lost to a full queue (wraps)
//!   [8..12)  u32  last_disc_code     BLEError code of the last disconnect (0 = none)
//!   [12..14) u16  free_heap_kb       free heap, KiB
//!   [14..18) u32  uptime_s           seconds since boot (resets => the board rebooted)
//!   [18]     u8   reset_reason       esp_reset_reason(): 4=PANIC, 6=task WDT, 9=BROWNOUT…
//!   [19]     u8   reserved
//!   [20..22) u16  conn_count         times a central has connected (wraps; resets => reboot)

use core::error;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use esp32_nimble::{
    enums::{PowerLevel, PowerType},
    utilities::BleUuid,
    uuid128, BLEAdvertisementData, BLEDevice, NimbleProperties,
};
use esp_idf_svc::hal::delay::FreeRtos;
use esp_idf_svc::hal::gpio::{PinDriver, Pull};
use esp_idf_svc::hal::peripherals::Peripherals;
use esp_idf_svc::nvs::{EspDefaultNvsPartition, EspNvs, NvsDefault};

/// Change to "WaterBall-B" before flashing the second board.
const BOARD_NAME: &str = "WaterBall-A";

/// Button wired between this GPIO and GND (uses the internal pull-up).
/// GPIO4 is a safe, non-strapping pin on the ESP32-WROOM.
const BUTTON_PIN: u32 = 4;

/// Press held at least this long counts as a long press (deduct).
const LONG_PRESS_MS: u128 = 600;
/// Ignore contact bounce shorter than this.
const DEBOUNCE_MS: u128 = 30;

const EVENT_POINT: u8 = 1;
const EVENT_DEDUCT: u8 = 2;

/// Game status written by the app (3rd byte of SCORE).
const STATUS_MATCH_OVER: u8 = 2;
const STATUS_GAME_OVER: u8 = 3;

const NVS_NAMESPACE: &str = "waterball";
const NVS_SCORE_KEY: &str = "score";

const SERVICE_UUID: BleUuid = uuid128!("5f1d0001-7c9e-4b1a-9b3a-1c2d3e4f5a60");
const EVENT_CHAR_UUID: BleUuid = uuid128!("5f1d0002-7c9e-4b1a-9b3a-1c2d3e4f5a60");
const SCORE_CHAR_UUID: BleUuid = uuid128!("5f1d0003-7c9e-4b1a-9b3a-1c2d3e4f5a60");
const STATS_CHAR_UUID: BleUuid = uuid128!("5f1d0004-7c9e-4b1a-9b3a-1c2d3e4f5a60");

/// Sentinel for "no active connection" in the shared connection handle.
const NO_CONN: u16 = 0xFFFF;
/// Most button events to buffer while the link is congested before dropping.
const EVENT_QUEUE_CAP: usize = 32;
/// Refresh + notify the diagnostics characteristic every N loop ticks (~10 ms each).
const STATS_EVERY_TICKS: u32 = 100; // ~1 s — keep radio activity (and current) low

/// Shared score state: [this side's score, opponent's score, status].
type GameState = Arc<Mutex<[u8; 3]>>;

fn persist_score(nvs: &Arc<Mutex<EspNvs<NvsDefault>>>, score: u8) {
    if let Err(e) = nvs.lock().unwrap().set_u8(NVS_SCORE_KEY, score) {
        log::warn!("nvs save failed: {e:?}");
    }
}

/// Apply a point/deduct to this side's stored score (saturating).
fn apply_offline(score: u8, code: u8) -> u8 {
    if code == EVENT_POINT {
        score.saturating_add(1)
    } else {
        score.saturating_sub(1)
    }
}

/// Why the chip last reset — the decisive clue for the rapid-click reboot
/// (PANIC = software/stack, BROWNOUT = power dip, TASK_WDT = a task hung).
fn reset_reason_name(r: esp_idf_svc::sys::esp_reset_reason_t) -> &'static str {
    use esp_idf_svc::sys::*;
    #[allow(non_upper_case_globals)]
    match r {
        esp_reset_reason_t_ESP_RST_POWERON => "power-on",
        esp_reset_reason_t_ESP_RST_EXT => "external pin",
        esp_reset_reason_t_ESP_RST_SW => "software restart",
        esp_reset_reason_t_ESP_RST_PANIC => "PANIC/abort",
        esp_reset_reason_t_ESP_RST_INT_WDT => "interrupt watchdog",
        esp_reset_reason_t_ESP_RST_TASK_WDT => "task watchdog",
        esp_reset_reason_t_ESP_RST_WDT => "other watchdog",
        esp_reset_reason_t_ESP_RST_DEEPSLEEP => "deep-sleep wake",
        esp_reset_reason_t_ESP_RST_BROWNOUT => "BROWNOUT (power dip)",
        esp_reset_reason_t_ESP_RST_SDIO => "SDIO",
        _ => "unknown",
    }
}

fn main() -> anyhow::Result<()> {
    
    esp_idf_svc::sys::link_patches();     //cpp patches because xtensa?
    esp_idf_svc::log::EspLogger::initialize_default();

    // Read WHY we last reset before anything else can overwrite it. Reported to
    // the app in STATS so a crash names its own cause (no tethering required).
    let reset_reason = unsafe { esp_idf_svc::sys::esp_reset_reason() };
    log::warn!("boot — last reset: {} ({reset_reason})", reset_reason_name(reset_reason));

    let peripherals = Peripherals::take()?;

    

    // Button input, active-low with internal pull-up.
    let button = PinDriver::input(peripherals.pins.gpio4, Pull::Up)?; //TODO: use paste crate to make dyynamic varible
    log::info!("button on GPIO{BUTTON_PIN} (wire to GND)");

    // Onboard LED (GPIO2 on most WROOM devkits): blinks on match/game over.
    
    let mut led = PinDriver::output(peripherals.pins.gpio2)?;

    // Non-volatile storage for this side's score (survives a board reset).
    let nvs_partition = EspDefaultNvsPartition::take()?;
    let nvs = Arc::new(Mutex::new(EspNvs::new(nvs_partition, NVS_NAMESPACE, true)?));
    let saved_score = nvs.lock().unwrap().get_u8(NVS_SCORE_KEY).ok().flatten().unwrap_or(0);
    log::info!("restored score {saved_score} from flash");

    let game: GameState = Arc::new(Mutex::new([saved_score, 0, 0]));
    let connected = Arc::new(AtomicBool::new(false));
    // Diagnostics shared with the BLE callbacks (u32 atomics only — the Xtensa
    // toolchain emulates these reliably; we avoid the narrower widths).
    let conn_handle = Arc::new(AtomicU32::new(NO_CONN as u32));
    let conn_count = Arc::new(AtomicU32::new(0));
    let last_disc_code = Arc::new(AtomicU32::new(0));

    // --- BLE peripheral -----------------------------------------------------
    // No pairing/bonding: Chrome connects without a PIN prompt, and none of
    // our characteristics need encryption.
    let ble_device = BLEDevice::take();

    // TX power 0 dBm (NOT the +9 dBm max). A real repro showed the board taking a
    // power-ON reset (esp_reset_reason=1) mid-session — the 3V3 rail collapses on
    // the current spike of a max-power radio burst on a marginal USB supply. The
    // received signal was a very strong ~-50 dBm, so we have ~40 dB to give back.
    // If it still power-on-resets, the supply itself is the problem (cable/port/cap).
    for pt in [PowerType::Advertising, PowerType::Default, PowerType::ConnHdl0] {
        ble_device.set_power(pt, PowerLevel::N0).ok();
    }

    let server = ble_device.get_server();

    let connected_on = connected.clone();
    let conn_handle_on = conn_handle.clone();
    let conn_count_on = conn_count.clone();
    server.on_connect(move |_, desc| {
        connected_on.store(true, Ordering::SeqCst);
        conn_handle_on.store(desc.conn_handle() as u32, Ordering::SeqCst);
        conn_count_on.fetch_add(1, Ordering::SeqCst);
        // The negotiated interval/timeout/MTU strongly shape link robustness, so
        // log them — a long interval or short timeout makes drops far likelier.
        log::info!(
            "connected: handle={} interval={} timeout={} mtu={}",
            desc.conn_handle(),
            desc.interval(),
            desc.timeout(),
            desc.mtu()
        );
    });

    let connected_off = connected.clone();
    let conn_handle_off = conn_handle.clone();
    let last_disc_off = last_disc_code.clone();
    let game_for_disc = game.clone();
    let nvs_for_disc = nvs.clone();
    server.on_disconnect(move |_, res| {
        connected_off.store(false, Ordering::SeqCst);
        conn_handle_off.store(NO_CONN as u32, Ordering::SeqCst);
        // The reason code is the single most useful diagnostic — keep it so the
        // app can read it back on the next connect ("the board telling the app
        // why it failed"). 0x208 = supervision timeout, 0x213 = peer closed, etc.
        let code = res.err().map(|e| e.code()).unwrap_or(0);
        last_disc_off.store(code, Ordering::SeqCst);
        // Persist this side's score once, on drop (not per write while connected).
        let score = game_for_disc.lock().unwrap()[0];
        persist_score(&nvs_for_disc, score);
        log::warn!("disconnected: reason_code={code:#06x}, saved score {score}");
    });

    let service = server.create_service(SERVICE_UUID);

    // Board -> app: button events.
    let event_char = service
        .lock()
        .create_characteristic(EVENT_CHAR_UUID, NimbleProperties::NOTIFY);

    // Score + status, readable (source of truth on reconnect) and writable.
    let score_char = service.lock().create_characteristic(
        SCORE_CHAR_UUID,
        NimbleProperties::READ | NimbleProperties::WRITE,
    );
    score_char.lock().set_value(&*game.lock().unwrap());

    // Diagnostics, readable any time and pushed ~2 Hz while connected.
    let stats_char = service.lock().create_characteristic(
        STATS_CHAR_UUID,
        NimbleProperties::READ | NimbleProperties::NOTIFY,
    );

    let game_for_write = game.clone();
    score_char.lock().on_write(move |args| {
        let data = args.recv_data();
        if data.len() >= 2 {
            let status = if data.len() >= 3 { data[2] } else { 0 };
            // Just update our shared score. Do NOT lock score_char here: the crate
            // already holds that lock for the whole write callback AND stores the
            // written bytes as the new readable value itself. Re-locking it (the
            // old `score_char_for_write.lock().set_value`) re-entered a
            // non-recursive pthread mutex and deadlocked the BLE host task on the
            // very first score write — THE root cause of the "disconnect"/reboot.
            *game_for_write.lock().unwrap() = [data[0], data[1], status];
        }
    });

    let advertising = ble_device.get_advertising();
    advertising.lock().set_data(
        BLEAdvertisementData::new()
            .name(BOARD_NAME)
            .add_service_uuid(SERVICE_UUID),
    )?;
    advertising.lock().start()?;
    log::info!("advertising as {BOARD_NAME}");

    // --- Button + LED + diagnostics loop ------------------------------------
    let boot = Instant::now();
    let mut pressed_at: Option<Instant> = None;
    let mut tick: u32 = 0;
    let mut was_connected = false;

    // Outgoing button events, drained one per tick (<=100/s) so a burst can't
    // flood NimBLE and drop the link.
    let mut queue: VecDeque<u8> = VecDeque::with_capacity(EVENT_QUEUE_CAP);

    // Diagnostics counters (wrapping is fine — the app diffs successive reads).
    let mut events_generated: u16 = 0;
    let mut notify_ok: u16 = 0;
    let mut notify_fail: u16 = 0;
    let mut events_dropped: u16 = 0;

    loop {
        // LED: blink while the app says the match/game is over, off otherwise.
        let status = game.lock().unwrap()[2];
        if status == STATUS_MATCH_OVER || status == STATUS_GAME_OVER {
            // ~4 Hz blink (loop tick is 10 ms)
            if tick % 25 < 13 {
                led.set_high().ok();
            } else {
                led.set_low().ok();
            }
        } else {
            led.set_low().ok();
        }

        let is_connected = connected.load(Ordering::SeqCst);

        // Link just dropped: fold any undelivered events into the offline score
        // so a congested-then-dropped burst is recovered on reconnect, not lost.
        if was_connected && !is_connected && !queue.is_empty() {
            let mut g = game.lock().unwrap();
            while let Some(code) = queue.pop_front() {
                g[0] = apply_offline(g[0], code);
            }
            let snapshot = *g;
            drop(g);
            persist_score(&nvs, snapshot[0]);
            score_char.lock().set_value(&snapshot);
        }
        was_connected = is_connected;

        // Button edge detection (fires on release).
        let down = button.is_low(); // active-low
        match (down, pressed_at) {
            (true, None) => pressed_at = Some(Instant::now()),
            (false, Some(start)) => {
                let held = start.elapsed().as_millis();
                pressed_at = None;
                let code = if held >= LONG_PRESS_MS {
                    Some(EVENT_DEDUCT)
                } else if held >= DEBOUNCE_MS {
                    Some(EVENT_POINT)
                } else {
                    None // contact bounce
                };
                if let Some(code) = code {
                    events_generated = events_generated.wrapping_add(1);
                    if is_connected {
                        // Hand to the BLE drainer; degrade gracefully if it backs up.
                        if queue.len() < EVENT_QUEUE_CAP {
                            queue.push_back(code);
                        } else {
                            events_dropped = events_dropped.wrapping_add(1);
                        }
                    } else {
                        // Phone is away: count locally; it reads this on reconnect.
                        let mut g = game.lock().unwrap();
                        g[0] = apply_offline(g[0], code);
                        let snapshot = *g;
                        drop(g);
                        persist_score(&nvs, snapshot[0]);
                        score_char.lock().set_value(&snapshot);
                    }
                }
            }
            _ => {}
        }

        // Deliver at most one queued event per tick, checking the result so
        // congestion is counted (and retried) rather than crashing the link.
        if is_connected {
            let handle = conn_handle.load(Ordering::SeqCst) as u16;
            if handle != NO_CONN {
                if let Some(&code) = queue.front() {
                    let ec = event_char.lock();
                    if ec.subscribed_count() > 0 {
                        match ec.notify_with(&[code], handle) {
                            Ok(()) => {
                                notify_ok = notify_ok.wrapping_add(1);
                                drop(ec);
                                queue.pop_front();
                            }
                            Err(_) => {
                                notify_fail = notify_fail.wrapping_add(1);
                                // leave it queued; retry next tick
                            }
                        }
                    }
                }
            }
        }

        // Periodically refresh + push the diagnostics characteristic. Kept light
        // on purpose: only RAM-local reads, no blocking NimBLE host calls (an
        // earlier RSSI poll here was a prime suspect for the reboot).
        if tick % STATS_EVERY_TICKS == 0 {
            let free_heap_kb = (unsafe { esp_idf_svc::sys::esp_get_free_heap_size() } / 1024) as u16;
            let uptime_s = boot.elapsed().as_secs() as u32;
            let disc = last_disc_code.load(Ordering::SeqCst);
            let ccount = conn_count.load(Ordering::SeqCst) as u16;

            let mut buf = [0u8; 22];
            buf[0..2].copy_from_slice(&events_generated.to_le_bytes());
            buf[2..4].copy_from_slice(&notify_ok.to_le_bytes());
            buf[4..6].copy_from_slice(&notify_fail.to_le_bytes());
            buf[6..8].copy_from_slice(&events_dropped.to_le_bytes());
            buf[8..12].copy_from_slice(&disc.to_le_bytes());
            buf[12..14].copy_from_slice(&free_heap_kb.to_le_bytes());
            buf[14..18].copy_from_slice(&uptime_s.to_le_bytes());
            buf[18] = reset_reason as u8; // esp_reset_reason: 4=PANIC, 6=task WDT, 9=BROWNOUT…
            buf[20..22].copy_from_slice(&ccount.to_le_bytes());

            stats_char.lock().set_value(&buf);
            // Push via notify_with so a failed send on a wedged link (ENOMEM) is
            // dropped silently instead of spamming the UART, unlike the no-arg notify().
            let handle = conn_handle.load(Ordering::SeqCst) as u16;
            if is_connected && handle != NO_CONN {
                stats_char.lock().notify_with(&buf, handle).ok();
            }
        }

        tick = tick.wrapping_add(1);
        FreeRtos::delay_ms(10);
    }
}
