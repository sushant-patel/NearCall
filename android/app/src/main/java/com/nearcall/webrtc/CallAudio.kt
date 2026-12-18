package com.nearcall.webrtc

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.util.Log

/**
 * Everything about the phone's audio during a call, in one place:
 *  1. "Communication" mode + loudspeaker (a video call is held away from the ear).
 *  2. Audio focus: we ask Android for the audio. If something else takes it (a phone call, an alarm,
 *     a voice assistant), Android tells us and we report "interrupted"; when it comes back, "resumed".
 *
 * Android only *tells* us about the interruption; it is our job to react (WebRtcEngine pauses mic + speaker).
 */
class CallAudio(context: Context, private val onInterrupted: (Boolean) -> Unit) {
  private val am = context.getSystemService(AudioManager::class.java)
  private var savedMode: Int? = null
  private var focusRequest: AudioFocusRequest? = null // API 26+

  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    when (change) {
      AudioManager.AUDIOFOCUS_GAIN -> {
        Log.i(TAG, "audio focus back")
        routeToSpeaker() // a phone call may have changed the routing while we were paused
        onInterrupted(false)
      }
      AudioManager.AUDIOFOCUS_LOSS,
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
        Log.i(TAG, "audio focus lost ($change)")
        onInterrupted(true)
      }
    }
  }

  fun start() {
    am ?: return
    if (savedMode == null) savedMode = am.mode
    am.mode = AudioManager.MODE_IN_COMMUNICATION
    routeToSpeaker()
    requestFocus()
  }

  fun stop() {
    am ?: return
    abandonFocus()
    if (Build.VERSION.SDK_INT >= 31) {
      am.clearCommunicationDevice()
    } else {
      @Suppress("DEPRECATION")
      am.isSpeakerphoneOn = false
    }
    savedMode?.let { am.mode = it }
    savedMode = null
  }

  private fun routeToSpeaker() {
    am ?: return
    if (Build.VERSION.SDK_INT >= 31) {
      am.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        ?.let { am.setCommunicationDevice(it) }
    } else {
      @Suppress("DEPRECATION")
      am.isSpeakerphoneOn = true
    }
  }

  private fun requestFocus() {
    am ?: return
    val result = if (Build.VERSION.SDK_INT >= 26) {
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build(),
        )
        .setOnAudioFocusChangeListener(focusListener)
        .build()
      focusRequest = req
      am.requestAudioFocus(req)
    } else {
      @Suppress("DEPRECATION")
      am.requestAudioFocus(focusListener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN)
    }
    Log.i(TAG, "audio focus request: ${if (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) "granted" else "not granted ($result)"}")
  }

  private fun abandonFocus() {
    am ?: return
    if (Build.VERSION.SDK_INT >= 26) {
      focusRequest?.let { am.abandonAudioFocusRequest(it) }
      focusRequest = null
    } else {
      @Suppress("DEPRECATION")
      am.abandonAudioFocus(focusListener)
    }
  }

  private companion object {
    const val TAG = "NearCall.Audio"
  }
}
