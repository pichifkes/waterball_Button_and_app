package com.waterball.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;

/**
 * Foreground service that keeps the app's process — and therefore the BLE
 * connections to the button boards — alive while the screen is off, the same
 * mechanism music apps use. Started when a game is in progress and stopped when
 * it ends (see BackgroundPlugin / app/src/background.js).
 */
public class KeepAliveService extends Service {
    public static final String CHANNEL_ID = "waterball_game";
    public static final int NOTIF_ID = 1;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("Water Ball")
                .setContentText("Game in progress — keeping the boards connected")
                .setSmallIcon(R.mipmap.ic_launcher)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();

        // connectedDevice type matches the BLE use case (and the manifest).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        } else {
            startForeground(NOTIF_ID, notification);
        }
        // restart if Android kills us under memory pressure
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /**
     * The user swiped the app away. Stop keeping the process alive and kill it so
     * the BLE GATT links to the boards are torn down cleanly. Otherwise this
     * foreground service keeps the dead app's connection open, the board never
     * sees a disconnect (so it never re-advertises), and the next app launch
     * can't find or reconnect to it.
     */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        stopForeground(true);
        stopSelf();
        // Ensure the process actually exits so Android closes the GATT client.
        android.os.Process.killProcess(android.os.Process.myPid());
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID, "Game in progress", NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            NotificationManager mgr = getSystemService(NotificationManager.class);
            if (mgr != null) mgr.createNotificationChannel(channel);
        }
    }
}
