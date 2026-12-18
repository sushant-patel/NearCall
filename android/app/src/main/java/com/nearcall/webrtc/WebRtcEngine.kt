package com.nearcall.webrtc

import android.content.Context
import android.util.Log
import com.nearcall.call.CallService
import com.nearcall.net.Signaling
import java.util.concurrent.Executors
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.Logging
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSink
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule

/**
 * Owns every native WebRTC / camera / audio resource in the app.
 *
 * Local pipeline (frames never leave native code):
 *   Camera2 ─► CameraVideoCapturer ─► VideoSource ─► VideoTrack ─┬─► local NearCallVideoView
 *                                                               └─► PeerConnection ─► encoder ─► UDP
 * Remote: UDP ─► decoder ─► remote VideoTrack ─► remote NearCallVideoView
 *
 * Call setup (SDP/ICE travel over our TCP signaling, handled here, never in JS):
 *   caller: createOffer ─► setLocal ─► OFFER ──────► callee: setRemote ─► createAnswer ─► setLocal ─► ANSWER
 *   caller: setRemote(ANSWER)                          both: ICE candidates as they are found
 *
 * Threading: all engine state is confined to ONE thread ("nearcall-webrtc"). WebRTC calls our observers
 * on its own internal threads, so every callback posts back here before touching state.
 */
object WebRtcEngine {
  private const val TAG = "NearCall.WebRTC"
  private const val STREAM_ID = "nearcall"
  private const val WIDTH = 1280
  private const val HEIGHT = 720
  private const val FPS = 30
  private const val MAX_PENDING_ICE = 64

  /** Call events for JS: kind = "ice" (value: new|checking|connected|...), "remoteVideo", "audio" (interrupted|resumed), "error". */
  interface Events {
    fun onCallEvent(kind: String, value: String)
  }

  @Volatile var events: Events? = null

  private val engineThread = Executors.newSingleThreadExecutor { r -> Thread(r, "nearcall-webrtc") }

  /** One shared OpenGL (EGL) context so the capturer, encoder, decoder and renderers can share GPU textures. */
  val eglBase: EglBase by lazy { EglBase.create() }

  // ---- state: touched only on engineThread ----
  private var factory: PeerConnectionFactory? = null
  private var capturer: CameraVideoCapturer? = null
  private var textureHelper: SurfaceTextureHelper? = null
  private var videoSource: VideoSource? = null
  private var localVideoTrack: VideoTrack? = null
  private val localSinks = mutableSetOf<VideoSink>()
  private var cameraEnabled = true

  private var appContext: Context? = null
  private var audioSource: AudioSource? = null
  private var localAudioTrack: AudioTrack? = null
  private var callAudio: CallAudio? = null
  private var micWanted = true // what the user chose with the mute button
  private var audioInterrupted = false // another app / a phone call has the audio right now

  private var pc: PeerConnection? = null
  private var remoteDescriptionSet = false
  private val pendingIce = ArrayList<IceCandidate>()
  private var remoteVideoTrack: VideoTrack? = null
  private var remoteAudioTrack: AudioTrack? = null
  private val remoteSinks = mutableSetOf<VideoSink>()

  @Volatile private var isFront = true

  // ======================= camera controls =======================

  /** Front ↔ back. Calls back with true if the front camera is now in use. */
  fun switchCamera(onResult: (Result<Boolean>) -> Unit) = engineThread.execute {
    val cap = capturer ?: return@execute onResult(Result.failure(IllegalStateException("Camera is not running")))
    if (!cameraEnabled) return@execute onResult(Result.failure(IllegalStateException("Camera is turned off")))
    cap.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler {
      override fun onCameraSwitchDone(isFrontCamera: Boolean) {
        isFront = isFrontCamera
        Log.d(TAG, "switchCamera: front=$isFrontCamera")
        onResult(Result.success(isFrontCamera))
      }

      override fun onCameraSwitchError(errorDescription: String?) {
        onResult(Result.failure(IllegalStateException(errorDescription ?: "Camera switch failed")))
      }
    })
  }

  // ======================= the call =======================

  /**
   * Creates the PeerConnection with local camera + mic. The caller also sends the OFFER; the callee waits
   * for it. Resolves once the PeerConnection exists, so the callee may safely send CALL_ACCEPT afterwards.
   */
  fun startCall(context: Context, caller: Boolean, onResult: (Result<Boolean>) -> Unit) = engineThread.execute {
    if (pc != null) return@execute onResult(Result.failure(IllegalStateException("A call is already active")))
    try {
      val ctx = context.applicationContext
      appContext = ctx
      val f = ensureFactory(ctx)
      ensureCamera(ctx)
      val aSource = f.createAudioSource(MediaConstraints())
      val aTrack = f.createAudioTrack("local-audio", aSource)
      audioSource = aSource
      localAudioTrack = aTrack

      // No STUN / TURN: the only candidates are this phone's own LAN addresses ("host candidates").
      val config = PeerConnection.RTCConfiguration(emptyList()).apply {
        sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        // keep gathering: if Wi-Fi drops and returns, new candidates are found and sent
        continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
      }
      val peer = f.createPeerConnection(config, pcObserver) ?: error("createPeerConnection returned null")
      pc = peer
      remoteDescriptionSet = false
      pendingIce.clear()
      peer.addTrack(localVideoTrack ?: error("no local video track"), listOf(STREAM_ID))
      peer.addTrack(aTrack, listOf(STREAM_ID))
      micWanted = true
      audioInterrupted = false
      callAudio = CallAudio(ctx) { interrupted -> engineThread.execute { onAudioInterruption(interrupted) } }
        .also { it.start() }
      CallService.start(ctx) // keeps camera + mic allowed if the user leaves the app mid-call
      Log.i(TAG, "call started as ${if (caller) "caller" else "callee"}")
      if (caller) createAndSend(peer, offer = true)
      onResult(Result.success(isFront))
    } catch (e: Exception) {
      Log.e(TAG, "startCall failed", e)
      endCallInternal()
      onResult(Result.failure(e))
    }
  }

  /** Hang up locally: closes the PeerConnection, stops camera + mic, restores audio routing. Idempotent. */
  fun endCall() = engineThread.execute { endCallInternal() }

  fun setMicEnabled(enabled: Boolean) = engineThread.execute {
    micWanted = enabled
    applyAudioState()
    Log.d(TAG, "mic enabled=$enabled")
  }

  /** A phone call / alarm took the audio (true) or gave it back (false): pause both directions meanwhile. */
  private fun onAudioInterruption(interrupted: Boolean) {
    if (pc == null || interrupted == audioInterrupted) return
    audioInterrupted = interrupted
    applyAudioState()
    emit("audio", if (interrupted) "interrupted" else "resumed")
  }

  /** Disabled track = silence is sent (mic) / nothing is played (speaker); the call itself stays up. */
  private fun applyAudioState() {
    localAudioTrack?.setEnabled(micWanted && !audioInterrupted)
    remoteAudioTrack?.setEnabled(!audioInterrupted)
  }

  /** Off = stop the camera hardware (privacy dot goes off) and send black frames; on = restart it. */
  fun setCameraEnabled(enabled: Boolean) = engineThread.execute {
    if (enabled == cameraEnabled) return@execute
    val cap = capturer ?: return@execute
    if (enabled) {
      cap.startCapture(WIDTH, HEIGHT, FPS)
      localVideoTrack?.setEnabled(true)
    } else {
      localVideoTrack?.setEnabled(false)
      stopCapturer(cap)
    }
    cameraEnabled = enabled
    Log.d(TAG, "camera enabled=$enabled")
  }

  /**
   * After the network came back: new ICE credentials → both phones gather fresh candidates on whatever
   * network they now have, and media resumes on the PeerConnection we kept. Only ONE phone (the Client)
   * calls this, so the two phones never send competing offers.
   */
  fun restartIce() = engineThread.execute {
    val peer = pc ?: return@execute
    if (peer.signalingState() != PeerConnection.SignalingState.STABLE) {
      return@execute run { Log.w(TAG, "ICE restart skipped: negotiation in progress") }
    }
    Log.i(TAG, "restarting ICE")
    peer.restartIce()
    createAndSend(peer, offer = true)
  }

  /** SDP / ICE messages from the other phone, routed here by Signaling (never through JS). */
  fun onSignal(msg: JSONObject) = engineThread.execute {
    val type = msg.optString("type")
    val peer = pc ?: return@execute run { Log.w(TAG, "ignoring $type: no active call") }
    when (type) {
      "OFFER" -> {
        // First OFFER (we are the callee) or an ICE-restart OFFER after a reconnect: both arrive in STABLE.
        if (peer.signalingState() != PeerConnection.SignalingState.STABLE) {
          return@execute run { Log.w(TAG, "ignoring OFFER in state ${peer.signalingState()}") }
        }
        val sdp = validSdp(msg) ?: return@execute
        setRemote(peer, SessionDescription.Type.OFFER, sdp) { createAndSend(peer, offer = false) }
      }
      "ANSWER" -> {
        if (peer.signalingState() != PeerConnection.SignalingState.HAVE_LOCAL_OFFER) {
          return@execute run { Log.w(TAG, "ignoring unexpected ANSWER") }
        }
        val sdp = validSdp(msg) ?: return@execute
        setRemote(peer, SessionDescription.Type.ANSWER, sdp) {}
      }
      "ICE" -> {
        val c = validIce(msg) ?: return@execute
        if (remoteDescriptionSet) {
          peer.addIceCandidate(c)
        } else if (pendingIce.size < MAX_PENDING_ICE) {
          // ICE can arrive before the OFFER/ANSWER is applied: hold it until it can be used
          pendingIce.add(c)
        }
      }
    }
  }

  private fun createAndSend(peer: PeerConnection, offer: Boolean) {
    val what = if (offer) "createOffer" else "createAnswer"
    val observer = object : SdpAdapter(what) {
      override fun onCreateSuccess(sdp: SessionDescription) = engineThread.execute {
        if (pc !== peer) return@execute
        peer.setLocalDescription(object : SdpAdapter("setLocalDescription") {
          override fun onSetSuccess() {
            Log.i(TAG, "sending ${if (offer) "OFFER" else "ANSWER"} (${sdp.description.length} chars)")
            Signaling.sendInternal(
              JSONObject().put("type", if (offer) "OFFER" else "ANSWER").put("sdp", sdp.description),
            )
          }
        }, sdp)
      }
    }
    if (offer) peer.createOffer(observer, MediaConstraints()) else peer.createAnswer(observer, MediaConstraints())
  }

  private fun setRemote(peer: PeerConnection, type: SessionDescription.Type, sdp: String, then: () -> Unit) {
    peer.setRemoteDescription(object : SdpAdapter("setRemoteDescription(${type.canonicalForm()})") {
      override fun onSetSuccess() = engineThread.execute {
        if (pc !== peer) return@execute
        remoteDescriptionSet = true
        Log.i(TAG, "remote ${type.canonicalForm()} applied; adding ${pendingIce.size} buffered ICE candidates")
        pendingIce.forEach { peer.addIceCandidate(it) }
        pendingIce.clear()
        then()
      }
    }, SessionDescription(type, sdp))
  }

  private val pcObserver = object : PeerConnection.Observer {
    override fun onIceCandidate(c: IceCandidate) {
      Signaling.sendInternal(
        JSONObject().put("type", "ICE").put("candidate", c.sdp).put("sdpMid", c.sdpMid)
          .put("sdpMLineIndex", c.sdpMLineIndex),
      )
    }

    override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
      Log.i(TAG, "ICE connection: $state")
      emit("ice", state.name.lowercase())
    }

    override fun onTrack(transceiver: RtpTransceiver) {
      val track = transceiver.receiver.track()
      if (track is VideoTrack) {
        engineThread.execute {
          remoteVideoTrack = track
          remoteSinks.forEach { track.addSink(it) }
          Log.i(TAG, "remote video track received")
          emit("remoteVideo", "on")
        }
      } else if (track is AudioTrack) {
        engineThread.execute {
          remoteAudioTrack = track
          applyAudioState()
        }
      }
    }

    override fun onSignalingChange(state: PeerConnection.SignalingState) {
      Log.d(TAG, "signaling: $state")
    }

    override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {
      Log.d(TAG, "gathering: $state")
    }

    override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
    override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
    override fun onAddStream(stream: MediaStream) = Unit
    override fun onRemoveStream(stream: MediaStream) = Unit
    override fun onDataChannel(channel: DataChannel) = Unit
    override fun onRenegotiationNeeded() = Unit
  }

  /** Default SdpObserver: failures are reported to JS; subclasses override the success they expect. */
  private open class SdpAdapter(private val what: String) : SdpObserver {
    override fun onCreateSuccess(sdp: SessionDescription) = Unit
    override fun onSetSuccess() = Unit
    override fun onCreateFailure(error: String?) = fail(error)
    override fun onSetFailure(error: String?) = fail(error)
    private fun fail(error: String?) {
      Log.e(TAG, "$what failed: $error")
      emit("error", "$what failed: $error")
    }
  }

  // ---- untrusted input from the other phone: check shape and size before handing it to WebRTC ----

  private fun validSdp(msg: JSONObject): String? {
    val sdp = msg.optString("sdp", "")
    if (sdp.isEmpty() || sdp.length > 32 * 1024 || !sdp.startsWith("v=0")) {
      Log.w(TAG, "dropping malformed SDP")
      return null
    }
    return sdp
  }

  private fun validIce(msg: JSONObject): IceCandidate? {
    val candidate = msg.optString("candidate", "")
    val mid = msg.optString("sdpMid", "")
    val index = msg.optInt("sdpMLineIndex", -1)
    if (candidate.isEmpty() || candidate.length > 1024 || mid.length > 32 || index !in 0..15) {
      Log.w(TAG, "dropping malformed ICE candidate")
      return null
    }
    return IceCandidate(mid, index, candidate)
  }

  // ======================= sinks (the on-screen views) =======================

  fun attachLocalSink(sink: VideoSink) = engineThread.execute {
    localSinks.add(sink)
    localVideoTrack?.addSink(sink)
  }

  fun attachRemoteSink(sink: VideoSink) = engineThread.execute {
    remoteSinks.add(sink)
    remoteVideoTrack?.addSink(sink)
  }

  fun detachSink(sink: VideoSink) = engineThread.execute {
    localSinks.remove(sink)
    localVideoTrack?.removeSink(sink)
    remoteSinks.remove(sink)
    remoteVideoTrack?.removeSink(sink)
  }

  // ======================= setup / teardown =======================

  private fun ensureFactory(context: Context): PeerConnectionFactory {
    factory?.let { return it }
    PeerConnectionFactory.initialize(
      PeerConnectionFactory.InitializationOptions.builder(context.applicationContext).createInitializationOptions(),
    )
    // Native WebRTC warnings/errors to logcat (tag "org.webrtc.Logging"), so a native failure explains itself.
    Logging.enableLogToDebugOutput(Logging.Severity.LS_WARNING)
    val adm = JavaAudioDeviceModule.builder(context.applicationContext)
      .setUseHardwareAcousticEchoCanceler(true) // speakerphone call: stop the far end hearing itself
      .setUseHardwareNoiseSuppressor(true)
      .createAudioDeviceModule()
    val options = PeerConnectionFactory.Options().apply {
      // Android's NetworkMonitor only knows networks registered with ConnectivityManager. A phone's own HOTSPOT
      // interface is not one of them, so with the monitor on, WebRTC gathered no candidate there and media
      // failed on hotspot (while our TCP signaling worked). With it off, WebRTC enumerates interfaces itself.
      disableNetworkMonitor = true
      // Keep media on the local network only: never mobile data, VPN or loopback.
      networkIgnoreMask = PeerConnectionFactory.Options.ADAPTER_TYPE_CELLULAR or
        PeerConnectionFactory.Options.ADAPTER_TYPE_VPN or
        PeerConnectionFactory.Options.ADAPTER_TYPE_LOOPBACK
    }
    return PeerConnectionFactory.builder()
      .setOptions(options)
      .setAudioDeviceModule(adm)
      .setVideoEncoderFactory(DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, true))
      .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglBase.eglBaseContext))
      .createPeerConnectionFactory()
      .also {
        factory = it
        Log.d(TAG, "PeerConnectionFactory created")
      }
  }

  private fun ensureCamera(ctx: Context) {
    if (localVideoTrack != null) return
    val f = ensureFactory(ctx)
    val enumerator = Camera2Enumerator(ctx)
    val names = enumerator.deviceNames
    val name = names.firstOrNull { enumerator.isFrontFacing(it) } ?: names.firstOrNull()
      ?: error("No camera found on this device")
    isFront = enumerator.isFrontFacing(name)

    val cap = enumerator.createCapturer(name, null)
    val helper = SurfaceTextureHelper.create("nearcall-capture", eglBase.eglBaseContext)
    val source = f.createVideoSource(/* isScreencast = */ false)
    cap.initialize(helper, ctx, source.capturerObserver)
    cap.startCapture(WIDTH, HEIGHT, FPS)
    val track = f.createVideoTrack("local-video", source)
    localSinks.forEach { track.addSink(it) }

    capturer = cap
    textureHelper = helper
    videoSource = source
    localVideoTrack = track
    cameraEnabled = true
    Log.d(TAG, "camera '$name' (front=$isFront) capturing ${WIDTH}x$HEIGHT@$FPS")
  }

  private fun endCallInternal() {
    val peer = pc
    if (peer == null && localAudioTrack == null && capturer == null) return // nothing running
    remoteVideoTrack?.let { t -> remoteSinks.forEach { t.removeSink(it) } }
    remoteVideoTrack = null // owned by the PeerConnection: disposed with it
    remoteAudioTrack = null
    peer?.dispose() // closes the connection (UDP ports, encoder, decoder) and frees it
    pc = null
    remoteDescriptionSet = false
    pendingIce.clear()
    localAudioTrack?.dispose()
    audioSource?.dispose()
    localAudioTrack = null
    audioSource = null
    releaseLocalMedia()
    callAudio?.stop()
    callAudio = null
    audioInterrupted = false
    appContext?.let { CallService.stop(it) }
    Log.i(TAG, "call ended, all media released")
  }

  /** Release order matters: stop the producer first, then dispose consumers → source → capturer → GPU helper. */
  private fun releaseLocalMedia() {
    if (capturer == null && localVideoTrack == null) return
    capturer?.let { if (cameraEnabled) stopCapturer(it) }
    localVideoTrack?.let { track ->
      localSinks.forEach { track.removeSink(it) }
      track.dispose()
    }
    videoSource?.dispose()
    capturer?.dispose()
    textureHelper?.dispose()
    localVideoTrack = null
    videoSource = null
    capturer = null
    textureHelper = null
    cameraEnabled = true
    Log.d(TAG, "local media released")
  }

  private fun stopCapturer(cap: CameraVideoCapturer) {
    try {
      cap.stopCapture() // blocks until the camera is closed
    } catch (e: InterruptedException) {
      Thread.currentThread().interrupt()
    }
  }

  private fun emit(kind: String, value: String) = events?.onCallEvent(kind, value)
}
