package com.nearcall.call

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import com.nearcall.MainActivity
import com.nearcall.net.Signaling
import com.nearcall.webrtc.WebRtcEngine

/**
 * Foreground service that runs ONLY while a call is active.
 *
 * Why: camera and microphone are "while-in-use" on Android 11+. When the user presses Home during a call,
 * the app goes to the background and Android would cut the camera and mic. A foreground service of type
 * camera|microphone (with its visible "ongoing call" notification) keeps them legally running, and keeps
 * the process alive so the signaling socket and the PeerConnection survive.
 */
class CallService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      val notification = buildNotification()
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
      Log.i(TAG, "foreground call service started")
    } catch (e: Exception) {
      // e.g. started while already in the background: the call still works while the app is visible
      Log.e(TAG, "could not start the foreground service", e)
      stopSelf()
    }
    return START_NOT_STICKY // if the system kills us, do not restart into a call that no longer exists
  }

  /** The user swiped NearCall away from Recents during a call: hang up and release everything. */
  override fun onTaskRemoved(rootIntent: Intent?) {
    Log.i(TAG, "task removed during a call: ending it")
    WebRtcEngine.endCall()
    Signaling.stop()
    stopSelf()
  }

  override fun onDestroy() {
    Log.i(TAG, "foreground call service stopped")
    super.onDestroy()
  }

  private fun buildNotification(): Notification {
    val manager = getSystemService(NotificationManager::class.java)
    val openApp = PendingIntent.getActivity(
      this,
      0,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Ongoing calls", NotificationManager.IMPORTANCE_LOW),
      )
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    return builder
      .setSmallIcon(android.R.drawable.presence_video_online)
      .setContentTitle("NearCall")
      .setContentText("Video call in progress. Tap to return.")
      .setContentIntent(openApp)
      .setOngoing(true)
      .build()
  }

  companion object {
    private const val TAG = "NearCall.Service"
    private const val CHANNEL_ID = "nearcall-call"
    private const val NOTIFICATION_ID = 1001

    fun start(context: Context) {
      val intent = Intent(context, CallService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
      } catch (e: Exception) {
        Log.e(TAG, "startForegroundService refused", e)
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, CallService::class.java))
    }
  }
}
