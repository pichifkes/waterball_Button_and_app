# Water Ball — Android app (APK)

The web app is wrapped with [Capacitor](https://capacitorjs.com) into a native
Android APK so it can run **in the background with the screen off** (a foreground
service keeps the BLE link to the boards alive, the way music apps stay alive),
and use **native Bluetooth** instead of Web Bluetooth.

The same React code runs in both places — `src/ble.js` uses native BLE
(`@capacitor-community/bluetooth-le`) when running in the app and Web Bluetooth
when running in a browser. The web TTS, scoring engine and firmware are unchanged.

## Install the prebuilt APK

A debug APK is checked in at the repo root: **`waterball.apk`**. Copy it to the
phone and open it (allow "install from unknown sources"). On first launch grant
**Nearby devices / Bluetooth** and **Notifications** permissions.

## Rebuild the APK

One-time toolchain (no sudo; uses conda for the JDK):

```bash
# JDK 17 (Gradle 8.2.1 here predates JDK 21)
conda create -n jdk17 openjdk=17 -y

# Android SDK command-line tools + platform 34 + build-tools
mkdir -p ~/Android/Sdk/cmdline-tools
curl -L -o /tmp/cmdtools.zip \
  https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q /tmp/cmdtools.zip -d ~/Android/Sdk/cmdline-tools
mv ~/Android/Sdk/cmdline-tools/cmdline-tools ~/Android/Sdk/cmdline-tools/latest
export ANDROID_HOME=~/Android/Sdk
yes | ~/Android/Sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=$ANDROID_HOME --licenses
~/Android/Sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=$ANDROID_HOME \
  "platform-tools" "platforms;android-34" "build-tools;34.0.0"
```

Then, from `app/`:

```bash
npm run build              # build the web bundle
npx cap copy android       # copy it into the Android project
cd android
export ANDROID_HOME=~/Android/Sdk JAVA_HOME=$HOME/anaconda3/envs/jdk17
export PATH="$JAVA_HOME/bin:$PATH"
echo "sdk.dir=$ANDROID_HOME" > local.properties
./gradlew assembleDebug    # -> app/build/outputs/apk/debug/app-debug.apk
```

Run `npx cap sync android` instead of `cap copy` after changing/adding Capacitor
plugins. Open in Android Studio with `npx cap open android` for a signed release
build (`assembleRelease` + signing config) when you're ready to ship.

## How the background service works

- `KeepAliveService.java` — a foreground service (type `connectedDevice`) with an
  ongoing notification; Android keeps the process and its BLE connections running
  while it's active, even with the screen off.
- `BackgroundPlugin.java` — a tiny Capacitor plugin exposing `start()` / `stop()`,
  registered in `MainActivity`.
- `src/background.js` — starts the service when the Play screen mounts and stops
  it when the game ends. No-op in the browser (there a screen wake lock is the
  best a web page can do).

Permissions and the `<service>` declaration are in
`android/app/src/main/AndroidManifest.xml`.
