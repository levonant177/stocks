#import <Foundation/Foundation.h>
#import <Capacitor/Capacitor.h>

CAP_PLUGIN(BitrixNativePlugin, "BitrixNative",
    CAP_PLUGIN_METHOD(getSession, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(login, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(logout, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(rest, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(uploadDiskFile, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(openExternal, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(notify, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(getVersion, CAPPluginReturnPromise);
    CAP_PLUGIN_METHOD(checkUpdate, CAPPluginReturnPromise);
)
