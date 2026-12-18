package com.nearcall.bridge

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager
import com.nearcall.webrtc.NearCallVideoViewManager

/**
 * Tells React Native which native modules this app provides.
 * Modules are created lazily: getModule() runs the first time JS asks for "NearCall".
 */
class NearCallPackage : BaseReactPackage() {

  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    when (name) {
      NativeNearCallSpec.NAME -> NearCallModule(reactContext)
      else -> null
    }

  /** Native UI components this app provides (used by Fabric when <NearCallVideoView/> mounts). */
  override fun createViewManagers(
    reactContext: ReactApplicationContext,
  ): List<ViewManager<in Nothing, in Nothing>> = listOf(NearCallVideoViewManager())

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    mapOf(
      NativeNearCallSpec.NAME to ReactModuleInfo(
        name = NativeNearCallSpec.NAME,
        className = NearCallModule::class.java.name,
        canOverrideExistingModule = false,
        needsEagerInit = false,
        isCxxModule = false,
        isTurboModule = true,
      ),
    )
  }
}
