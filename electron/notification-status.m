/**
 * Asks macOS whether this app may show notifications. Electron has no call for
 * it, and reports a notification macOS withheld as shown.
 *
 * A Node-API addon, because macOS only answers for the app that asks, so it has
 * to run inside Blitz. `electron/notification-status.mjs` compiles and loads it.
 *
 * Exports `status()`, a promise for a `UNAuthorizationStatus` (0 not asked yet,
 * 1 denied, 2 and up allowed), or -1 when macOS doesn't answer.
 */

#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

// The few Node-API declarations used here. The API is stable across versions,
// so declaring them avoids needing Node's headers to compile this.
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_deferred__ *napi_deferred;
typedef struct napi_async_work__ *napi_async_work;
typedef struct napi_callback_info__ *napi_callback_info;
typedef int napi_status;
extern napi_status napi_create_function(napi_env, const char *, size_t,
                                        napi_value (*)(napi_env, napi_callback_info),
                                        void *, napi_value *);
extern napi_status napi_set_named_property(napi_env, napi_value, const char *, napi_value);
extern napi_status napi_create_promise(napi_env, napi_deferred *, napi_value *);
extern napi_status napi_resolve_deferred(napi_env, napi_deferred, napi_value);
extern napi_status napi_create_int32(napi_env, int32_t, napi_value *);
extern napi_status napi_create_string_utf8(napi_env, const char *, size_t, napi_value *);
extern napi_status napi_create_async_work(napi_env, napi_value, napi_value,
                                          void (*)(napi_env, void *),
                                          void (*)(napi_env, napi_status, void *),
                                          void *, napi_async_work *);
extern napi_status napi_queue_async_work(napi_env, napi_async_work);
extern napi_status napi_delete_async_work(napi_env, napi_async_work);

_Static_assert(UNAuthorizationStatusDenied == 1, "MAC_DENIED in notification-status.mjs");

/** One question to macOS, and the promise waiting for its answer. */
typedef struct {
  napi_deferred deferred;
  napi_async_work work;
  int32_t status;
} Request;

/** Asks macOS on a worker thread, giving up after two seconds. */
static void ask(napi_env env, void *data) {
  @autoreleasepool {
    // Without a bundle, such as in plain Node.js, asking raises an exception.
    if (!NSBundle.mainBundle.bundleIdentifier) return;
    dispatch_semaphore_t answered = dispatch_semaphore_create(0);
    // The block owns this, so an answer after the timeout has somewhere to go.
    __block int32_t status = -1;
    [UNUserNotificationCenter.currentNotificationCenter
        getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
          status = (int32_t)settings.authorizationStatus;
          dispatch_semaphore_signal(answered);
        }];
    if (dispatch_semaphore_wait(answered, dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC)) == 0)
      ((Request *)data)->status = status;
  }
}

/** Settles the promise on the main thread and frees the request. */
static void answer(napi_env env, napi_status workStatus, void *data) {
  Request *request = data;
  napi_value status;
  napi_create_int32(env, request->status, &status);
  napi_resolve_deferred(env, request->deferred, status);
  napi_delete_async_work(env, request->work);
  free(request);
}

/** `status()`: starts asking and returns the promise. */
static napi_value getStatus(napi_env env, napi_callback_info info) {
  Request *request = malloc(sizeof(Request));
  request->status = -1;
  napi_value promise, name;
  napi_create_promise(env, &request->deferred, &promise);
  napi_create_string_utf8(env, "blitz:notification-status", SIZE_MAX, &name);
  napi_create_async_work(env, NULL, name, ask, answer, request, &request->work);
  napi_queue_async_work(env, request->work);
  return promise;
}

/** Called by Node.js when the addon is loaded. */
__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env,
                                                                         napi_value exports) {
  napi_value function;
  napi_create_function(env, "status", SIZE_MAX, getStatus, NULL, &function);
  napi_set_named_property(env, exports, "status", function);
  return exports;
}
