// ReSchuhe Studio OS.app: a native window around the local studio server.
// The server is started through scripts/studio-app-launcher.mjs; this file only shows it.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <Security/Security.h>
#import <LocalAuthentication/LocalAuthentication.h>
#include <signal.h>

static NSString *RSLanguage(void) {
  NSString *preferred = NSLocale.preferredLanguages.firstObject ?: @"de";
  return [preferred hasPrefix:@"ru"] ? @"ru" : @"de";
}

// Local dictionary: German is the primary and fallback language, Russian the second.
static NSString *RSText(NSString *key) {
  static NSDictionary<NSString *, NSDictionary<NSString *, NSString *> *> *text;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    text = @{
      @"de": @{
        @"starting": @"ReSchuhe Studio OS wird gestartet …",
        @"errorTitle": @"ReSchuhe Studio OS kann nicht starten",
        @"stoppedTitle": @"Der Studio-Server wurde beendet",
        @"stoppedBody": @"Nicht gespeicherte Eingaben im Fenster sind nicht mehr erreichbar. Sie können den Server neu starten.",
        @"restart": @"Neu starten", @"quit": @"Beenden", @"ok": @"OK", @"cancel": @"Abbrechen",
        @"code": @"Technischer Code", @"contact": @"Bitte wenden Sie sich an die Studioleitung.",
        @"downloadFailed": @"Die Datei konnte nicht gespeichert werden.",
        @"stopping": @"ReSchuhe Studio OS wird beendet …",
        @"menuAbout": @"Über ReSchuhe Studio OS", @"menuHide": @"ReSchuhe Studio OS ausblenden",
        @"menuHideOthers": @"Andere ausblenden", @"menuShowAll": @"Alle einblenden", @"menuQuit": @"ReSchuhe Studio OS beenden",
        @"menuFile": @"Ablage", @"menuClose": @"Fenster schließen", @"menuPrint": @"Drucken …",
        @"menuEdit": @"Bearbeiten", @"menuUndo": @"Widerrufen", @"menuRedo": @"Wiederholen", @"menuCut": @"Ausschneiden",
        @"menuCopy": @"Kopieren", @"menuPaste": @"Einsetzen", @"menuSelectAll": @"Alles auswählen", @"menuFind": @"Suchen …",
        @"menuView": @"Darstellung", @"menuReload": @"Neu laden", @"menuBack": @"Zurück", @"menuForward": @"Vorwärts",
        @"menuActualSize": @"Originalgröße", @"menuZoomIn": @"Vergrößern", @"menuZoomOut": @"Verkleinern",
        @"menuFullScreen": @"Vollbild", @"menuWindow": @"Fenster", @"menuMinimize": @"Im Dock ablegen", @"menuZoom": @"Zoomen",
        @"NODE_VERSION": @"Die benötigte Node.js-Version ist auf diesem Mac nicht installiert.",
        @"BUILD_MISSING": @"Die installierte Version ist unvollständig.",
        @"BUILD_UNPACKAGED": @"Die installierte Version wurde nach der Installation verändert.",
        @"NATIVE_TOOLS_MISSING": @"Die Fotowerkzeuge der installierten Version fehlen.",
        @"DATA_ROOT_MISSING": @"Der Datenordner des Studios wurde nicht gefunden.",
        @"PORT_BUSY": @"Der Studio-Port wird von einem anderen Programm verwendet. Es wurde kein Programm beendet.",
        @"SERVER_EXIT": @"Der Studio-Server wurde unerwartet beendet.",
        @"START_TIMEOUT": @"Der Studio-Server hat nicht rechtzeitig geantwortet.",
        @"NOT_LOOPBACK": @"Der Studio-Server war nicht ausschließlich lokal erreichbar und wurde gestoppt.",
        @"LAUNCHER_MISSING": @"Die installierte Version wurde nicht gefunden.",
        @"STORAGE_UNAVAILABLE": @"Der Studio-Server erreicht die Studiodaten nicht. Die Daten wurden nicht verändert.",
        @"SCHEMA_INCOMPATIBLE": @"Die Studiodaten passen nicht zu dieser Version. Es wurde nichts umgestellt.",
        @"generic": @"Der Studio-Server konnte nicht gestartet werden.",
        @"touchIdReason": @"die Anmeldung bei ReSchuhe Studio OS zu bestätigen",
      },
      @"ru": @{
        @"starting": @"ReSchuhe Studio OS запускается …",
        @"errorTitle": @"ReSchuhe Studio OS не удаётся запустить",
        @"stoppedTitle": @"Сервер студии остановлен",
        @"stoppedBody": @"Несохранённые данные в окне больше недоступны. Сервер можно запустить снова.",
        @"restart": @"Запустить снова", @"quit": @"Завершить", @"ok": @"ОК", @"cancel": @"Отмена",
        @"code": @"Технический код", @"contact": @"Обратитесь к руководителю студии.",
        @"downloadFailed": @"Не удалось сохранить файл.",
        @"stopping": @"ReSchuhe Studio OS завершается …",
        @"menuAbout": @"О ReSchuhe Studio OS", @"menuHide": @"Скрыть ReSchuhe Studio OS",
        @"menuHideOthers": @"Скрыть остальные", @"menuShowAll": @"Показать все", @"menuQuit": @"Завершить ReSchuhe Studio OS",
        @"menuFile": @"Файл", @"menuClose": @"Закрыть окно", @"menuPrint": @"Напечатать …",
        @"menuEdit": @"Правка", @"menuUndo": @"Отменить", @"menuRedo": @"Повторить", @"menuCut": @"Вырезать",
        @"menuCopy": @"Скопировать", @"menuPaste": @"Вставить", @"menuSelectAll": @"Выбрать все", @"menuFind": @"Найти …",
        @"menuView": @"Вид", @"menuReload": @"Обновить", @"menuBack": @"Назад", @"menuForward": @"Вперёд",
        @"menuActualSize": @"Фактический размер", @"menuZoomIn": @"Увеличить", @"menuZoomOut": @"Уменьшить",
        @"menuFullScreen": @"Во весь экран", @"menuWindow": @"Окно", @"menuMinimize": @"Свернуть в Dock", @"menuZoom": @"Изменить масштаб",
        @"NODE_VERSION": @"На этом Mac не установлена нужная версия Node.js.",
        @"BUILD_MISSING": @"Установленная версия неполная.",
        @"BUILD_UNPACKAGED": @"Установленная версия изменена после установки.",
        @"NATIVE_TOOLS_MISSING": @"В установленной версии нет утилит для фотографий.",
        @"DATA_ROOT_MISSING": @"Не найдена папка данных студии.",
        @"PORT_BUSY": @"Порт студии занят другой программой. Ни одна программа не была остановлена.",
        @"SERVER_EXIT": @"Сервер студии неожиданно завершился.",
        @"START_TIMEOUT": @"Сервер студии не ответил вовремя.",
        @"NOT_LOOPBACK": @"Сервер студии был доступен не только локально и остановлен.",
        @"LAUNCHER_MISSING": @"Установленная версия не найдена.",
        @"STORAGE_UNAVAILABLE": @"Сервер студии не получил доступ к данным студии. Данные не изменены.",
        @"SCHEMA_INCOMPATIBLE": @"Данные студии не подходят к этой версии. Ничего не преобразовано.",
        @"generic": @"Не удалось запустить сервер студии.",
        @"touchIdReason": @"подтвердить вход в ReSchuhe Studio OS",
      },
    };
  });
  return text[RSLanguage()][key] ?: text[@"de"][key] ?: text[@"de"][@"generic"];
}

@class RSAppDelegate;
@interface RSWindowController : NSObject <NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, weak) RSAppDelegate *owner;
- (instancetype)initWithConfiguration:(WKWebViewConfiguration *)configuration owner:(RSAppDelegate *)owner main:(BOOL)main;
- (void)print;
@end

@interface RSAppDelegate : NSObject <NSApplicationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply>
@property(nonatomic, strong) NSMutableArray<RSWindowController *> *windows;
@property(nonatomic, strong) NSTask *launcher;
@property(nonatomic, strong) NSPipe *launcherInput;
@property(nonatomic, strong) NSMutableString *launcherOutput;
@property(nonatomic, copy) NSString *origin;
@property(nonatomic) BOOL ownsServer;
@property(nonatomic) BOOL terminating;
@property(nonatomic) BOOL failed;
@property(nonatomic, strong) NSView *startView;
@property(nonatomic, strong) NSTextField *startLabel;
- (BOOL)isStudioURL:(NSURL *)url;
- (void)report:(NSString *)kind url:(NSURL *)url;
- (void)forgetWindow:(RSWindowController *)controller;
@end

@implementation RSWindowController
- (instancetype)initWithConfiguration:(WKWebViewConfiguration *)configuration owner:(RSAppDelegate *)owner main:(BOOL)main {
  if (!(self = [super init])) return nil;
  _owner = owner;
  NSRect frame = NSMakeRect(0, 0, 1280, 820);
  _window = [[NSWindow alloc] initWithContentRect:frame
                                        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                                          backing:NSBackingStoreBuffered defer:NO];
  _window.title = @"ReSchuhe Studio OS";
  _window.minSize = NSMakeSize(720, 520);
  _window.releasedWhenClosed = NO;
  _window.delegate = self;
  _window.tabbingMode = NSWindowTabbingModeDisallowed;
  _window.backgroundColor = [NSColor colorWithSRGBRed:0xF6/255.0 green:0xF5/255.0 blue:0xEF/255.0 alpha:1];
  [_window center];
  if (main) [_window setFrameAutosaveName:@"ReSchuheStudioMainWindow"];
  _webView = [[WKWebView alloc] initWithFrame:frame configuration:configuration];
  _webView.navigationDelegate = self;
  _webView.UIDelegate = self;
  _webView.allowsBackForwardNavigationGestures = YES;
  _webView.allowsMagnification = YES;
  _webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  return self;
}

- (void)show { _window.contentView = _webView; [_window makeKeyAndOrderFront:nil]; }

- (void)windowWillClose:(NSNotification *)notification { [_owner forgetWindow:self]; }

- (void)print {
  NSPrintInfo *info = [NSPrintInfo.sharedPrintInfo copy];
  info.horizontalPagination = NSPrintingPaginationModeAutomatic;
  info.verticalPagination = NSPrintingPaginationModeAutomatic;
  NSPrintOperation *operation = [_webView printOperationWithPrintInfo:info];
  operation.view.frame = _webView.bounds;
  operation.showsPrintPanel = YES;
  operation.showsProgressPanel = YES;
  [operation runOperationModalForWindow:_window delegate:nil didRunSelector:nil contextInfo:NULL];
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
  NSURL *url = action.request.URL;
  if (action.shouldPerformDownload) { decisionHandler(WKNavigationActionPolicyDownload); return; }
  NSString *scheme = url.scheme.lowercaseString ?: @"";
  if ([_owner isStudioURL:url] || [scheme isEqualToString:@"about"] || [scheme isEqualToString:@"blob"] || [scheme isEqualToString:@"data"]) {
    decisionHandler(WKNavigationActionPolicyAllow); return;
  }
  // Only the local studio is shown in this window; everything else goes to the default app.
  if (action.targetFrame == nil || action.targetFrame.isMainFrame) {
    if ([@[@"http", @"https", @"mailto", @"tel"] containsObject:scheme]) [NSWorkspace.sharedWorkspace openURL:url];
  }
  decisionHandler(WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationResponse:(WKNavigationResponse *)response decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
  NSString *disposition = nil;
  if ([response.response isKindOfClass:NSHTTPURLResponse.class]) disposition = [(NSHTTPURLResponse *)response.response valueForHTTPHeaderField:@"Content-Disposition"];
  if (!response.canShowMIMEType || [disposition.lowercaseString hasPrefix:@"attachment"]) decisionHandler(WKNavigationResponsePolicyDownload);
  else decisionHandler(WKNavigationResponsePolicyAllow);
}

- (void)webView:(WKWebView *)webView navigationAction:(WKNavigationAction *)action didBecomeDownload:(WKDownload *)download { download.delegate = self; }
- (void)webView:(WKWebView *)webView navigationResponse:(WKNavigationResponse *)response didBecomeDownload:(WKDownload *)download { download.delegate = self; }

- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response suggestedFilename:(NSString *)suggestedFilename completionHandler:(void (^)(NSURL *))completionHandler {
  NSSavePanel *panel = [NSSavePanel savePanel];
  panel.nameFieldStringValue = suggestedFilename.lastPathComponent.length ? suggestedFilename.lastPathComponent : @"ReSchuhe";
  panel.directoryURL = [NSFileManager.defaultManager URLsForDirectory:NSDownloadsDirectory inDomains:NSUserDomainMask].firstObject;
  [panel beginSheetModalForWindow:_window completionHandler:^(NSModalResponse result) {
    if (result != NSModalResponseOK || !panel.URL) { completionHandler(nil); return; }
    // The save panel already asked before replacing; WebKit refuses an existing file.
    [NSFileManager.defaultManager removeItemAtURL:panel.URL error:nil];
    completionHandler(panel.URL);
  }];
}

- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(NSData *)resumeData {
  if ([error.domain isEqualToString:NSURLErrorDomain] && error.code == NSURLErrorCancelled) return;
  NSAlert *alert = [NSAlert new];
  alert.messageText = RSText(@"downloadFailed");
  [alert beginSheetModalForWindow:_window completionHandler:nil];
}

- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
  if (![_owner isStudioURL:action.request.URL]) {
    NSString *scheme = action.request.URL.scheme.lowercaseString ?: @"";
    if ([@[@"http", @"https", @"mailto", @"tel"] containsObject:scheme]) [NSWorkspace.sharedWorkspace openURL:action.request.URL];
    return nil;
  }
  RSWindowController *child = [[RSWindowController alloc] initWithConfiguration:configuration owner:_owner main:NO];
  [_owner.windows addObject:child];
  NSRect parent = _window.frame;
  [child.window setFrameOrigin:NSMakePoint(NSMinX(parent) + 28, NSMinY(parent) - 28)];
  [child show];
  return child.webView;
}

- (void)webViewDidClose:(WKWebView *)webView { if (_window != _owner.windows.firstObject.window) [_window close]; }

- (void)webView:(WKWebView *)webView runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))completionHandler {
  NSOpenPanel *panel = [NSOpenPanel openPanel];
  panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
  panel.canChooseDirectories = parameters.allowsDirectories;
  panel.canChooseFiles = YES;
  [panel beginSheetModalForWindow:_window completionHandler:^(NSModalResponse result) {
    completionHandler(result == NSModalResponseOK ? panel.URLs : nil);
  }];
}

- (void)webView:(WKWebView *)webView runJavaScriptAlertPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(void))completionHandler {
  NSAlert *alert = [NSAlert new];
  alert.messageText = message;
  [alert addButtonWithTitle:RSText(@"ok")];
  [alert beginSheetModalForWindow:_window completionHandler:^(NSModalResponse r) { completionHandler(); }];
}

- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))completionHandler {
  NSAlert *alert = [NSAlert new];
  alert.messageText = message;
  [alert addButtonWithTitle:RSText(@"ok")];
  [alert addButtonWithTitle:RSText(@"cancel")];
  [alert beginSheetModalForWindow:_window completionHandler:^(NSModalResponse r) { completionHandler(r == NSAlertFirstButtonReturn); }];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation { [_owner report:@"RS_PAGE" url:webView.URL]; }
- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
  if (!([error.domain isEqualToString:NSURLErrorDomain] && error.code == NSURLErrorCancelled)) [_owner report:@"RS_PAGE_FAILED" url:webView.URL];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView { [_owner report:@"RS_PAGE_CRASHED" url:webView.URL]; [webView reload]; }
@end

@implementation RSAppDelegate
- (BOOL)isStudioURL:(NSURL *)url {
  if (!url || !_origin) return NO;
  NSURL *studio = [NSURL URLWithString:_origin];
  return [url.scheme isEqualToString:@"http"] && [url.host isEqualToString:@"127.0.0.1"] && [url.port isEqualToNumber:studio.port];
}

- (void)forgetWindow:(RSWindowController *)controller { [_windows removeObject:controller]; }

// Diagnostics for the studio log: only the first path segment, never record ids or queries.
- (void)report:(NSString *)kind url:(NSURL *)url {
  if (!_launcherInput) return;
  NSString *segment = url.pathComponents.count > 1 ? url.pathComponents[1] : @"";
  NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:@"abcdefghijklmnopqrstuvwxyz-"];
  if ([segment.lowercaseString rangeOfCharacterFromSet:allowed.invertedSet].location != NSNotFound) segment = @"?";
  NSString *line = [NSString stringWithFormat:@"%@ /%@\n", kind, segment.lowercaseString];
  @try { [_launcherInput.fileHandleForWriting writeData:[line dataUsingEncoding:NSUTF8StringEncoding]]; } @catch (NSException *e) { /* launcher gone */ }
}

// window.print() is bridged here because WebKit has no public print panel for pages.
// One handler for all windows: child windows share the parent's content controller.
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
  if (![message.name isEqualToString:@"rsPrint"] || !message.frameInfo.isMainFrame || ![self isStudioURL:message.frameInfo.request.URL]) return;
  for (RSWindowController *window in _windows) if (window.webView == message.webView) { [window print]; return; }
}

// Remembered sign-in (owner decision 05.12.2026): Admin and Management only, enforced by the server.
// The device token lives in the login keychain under this app's access list. Without an Apple Developer ID
// the Secure Enclave cannot bind it to Touch ID, so this app requires Touch ID (no Mac password fallback)
// before releasing it, and drops it when the enrolled fingerprints changed since it was stored.
static NSString *RSKeychainService(void) {
  return [(NSBundle.mainBundle.bundleIdentifier ?: @"studio.reschuhe.os") stringByAppendingString:@".remembered-sign-in"];
}
static BOOL RSMatches(id value, NSString *pattern) {
  return [value isKindOfClass:NSString.class] && [(NSString *)value rangeOfString:pattern options:NSRegularExpressionSearch].location != NSNotFound;
}
static NSString *const RSIdPattern = @"^[0-9a-fA-F-]{36}$";
static NSString *const RSTokenPattern = @"^[A-Za-z0-9_-]{43}$";
static NSMutableDictionary *RSKeychainQuery(NSString *employeeId) {
  NSMutableDictionary *query = [@{(id)kSecClass: (id)kSecClassGenericPassword, (id)kSecAttrService: RSKeychainService()} mutableCopy];
  if (employeeId) query[(id)kSecAttrAccount] = employeeId;
  return query;
}

- (NSArray<NSDictionary *> *)keychainEntries {
  NSMutableDictionary *query = RSKeychainQuery(nil);
  query[(id)kSecMatchLimit] = (id)kSecMatchLimitAll;
  query[(id)kSecReturnAttributes] = @YES;
  CFTypeRef found = NULL;
  if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &found) != errSecSuccess || !found) return @[];
  NSArray *items = (__bridge_transfer NSArray *)found;
  NSMutableArray *entries = [NSMutableArray new];
  for (NSDictionary *item in items) {
    NSString *account = item[(id)kSecAttrAccount];
    NSData *name = item[(id)kSecAttrGeneric];
    NSString *displayName = [name isKindOfClass:NSData.class] ? [[NSString alloc] initWithData:name encoding:NSUTF8StringEncoding] : nil;
    if (RSMatches(account, RSIdPattern) && displayName.length > 0 && displayName.length <= 120) [entries addObject:@{@"employeeId": account, @"displayName": displayName}];
  }
  return entries;
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(void (^)(id _Nullable, NSString * _Nullable))replyHandler {
  NSDictionary *refused = @{@"ok": @NO};
  if (![message.name isEqualToString:@"rsKeychain"] || !message.frameInfo.isMainFrame || ![self isStudioURL:message.frameInfo.request.URL]
      || ![message.body isKindOfClass:NSDictionary.class]) { replyHandler(refused, nil); return; }
  NSDictionary *body = message.body;
  NSString *operation = body[@"op"];
  if ([operation isEqual:@"list"]) { replyHandler(@{@"ok": @YES, @"entries": [self keychainEntries]}, nil); return; }
  if (!RSMatches(body[@"employeeId"], RSIdPattern)) { replyHandler(refused, nil); return; }
  NSString *employeeId = [body[@"employeeId"] lowercaseString];
  if ([operation isEqual:@"forget"]) {
    SecItemDelete((__bridge CFDictionaryRef)RSKeychainQuery(employeeId));
    replyHandler(@{@"ok": @YES}, nil); return;
  }
  if ([operation isEqual:@"replace"]) {
    if (!RSMatches(body[@"token"], RSTokenPattern)) { replyHandler(refused, nil); return; }
    NSDictionary *change = @{(id)kSecValueData: [body[@"token"] dataUsingEncoding:NSUTF8StringEncoding]};
    OSStatus status = SecItemUpdate((__bridge CFDictionaryRef)RSKeychainQuery(employeeId), (__bridge CFDictionaryRef)change);
    replyHandler(@{@"ok": @(status == errSecSuccess)}, nil); return;
  }
  BOOL store = [operation isEqual:@"store"], unlock = [operation isEqual:@"unlock"];
  NSString *displayName = body[@"displayName"];
  if ((!store && !unlock) || (store && (!RSMatches(body[@"token"], RSTokenPattern) || ![displayName isKindOfClass:NSString.class]
      || displayName.length == 0 || displayName.length > 120 || [displayName rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound))) {
    replyHandler(refused, nil); return;
  }
  NSString *reason = [body[@"reason"] isKindOfClass:NSString.class] && [body[@"reason"] length] > 0 && [body[@"reason"] length] <= 200 ? body[@"reason"] : RSText(@"touchIdReason");
  NSString *token = body[@"token"];
  LAContext *context = [LAContext new];
  context.localizedFallbackTitle = @""; // Touch ID only: the shared Mac's password is known to all staff.
  NSError *unavailable = nil;
  if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:&unavailable]) { replyHandler(@{@"ok": @NO, @"reason": @"BIOMETRY_UNAVAILABLE"}, nil); return; }
  [context evaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics localizedReason:reason reply:^(BOOL success, NSError *error) {
    NSData *domainState = context.evaluatedPolicyDomainState;
    dispatch_async(dispatch_get_main_queue(), ^{
      if (!success || !domainState) { replyHandler(@{@"ok": @NO}, nil); return; }
      NSString *fingerprints = [domainState base64EncodedStringWithOptions:0];
      if (store) {
        SecItemDelete((__bridge CFDictionaryRef)RSKeychainQuery(employeeId));
        NSMutableDictionary *item = RSKeychainQuery(employeeId);
        item[(id)kSecAttrLabel] = @"ReSchuhe Studio OS · Touch ID";
        item[(id)kSecAttrGeneric] = [displayName dataUsingEncoding:NSUTF8StringEncoding];
        item[(id)kSecAttrComment] = fingerprints;
        item[(id)kSecValueData] = [token dataUsingEncoding:NSUTF8StringEncoding];
        replyHandler(@{@"ok": @(SecItemAdd((__bridge CFDictionaryRef)item, NULL) == errSecSuccess)}, nil);
        return;
      }
      NSMutableDictionary *query = RSKeychainQuery(employeeId);
      query[(id)kSecReturnData] = @YES;
      query[(id)kSecReturnAttributes] = @YES;
      query[(id)kSecMatchLimit] = (id)kSecMatchLimitOne;
      CFTypeRef found = NULL;
      if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &found) != errSecSuccess || !found) { replyHandler(@{@"ok": @NO}, nil); return; }
      NSDictionary *item = (__bridge_transfer NSDictionary *)found;
      if (![item[(id)kSecAttrComment] isEqual:fingerprints]) {
        // A fingerprint was added or removed since this sign-in was remembered: it is no longer trusted.
        SecItemDelete((__bridge CFDictionaryRef)RSKeychainQuery(employeeId));
        replyHandler(@{@"ok": @NO, @"reason": @"BIOMETRY_CHANGED"}, nil); return;
      }
      NSString *value = [[NSString alloc] initWithData:item[(id)kSecValueData] encoding:NSUTF8StringEncoding];
      replyHandler(RSMatches(value, RSTokenPattern) ? @{@"ok": @YES, @"token": value} : @{@"ok": @NO}, nil);
    });
  }];
}

- (WKWebViewConfiguration *)configuration {
  WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
  configuration.websiteDataStore = WKWebsiteDataStore.defaultDataStore;
  configuration.applicationNameForUserAgent = @"ReSchuheStudioOS";
  configuration.preferences.elementFullscreenEnabled = NO;
  WKUserContentController *content = [WKUserContentController new];
  NSString *bridge = @"(()=>{const h=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.rsPrint;if(h){window.print=()=>h.postMessage(null);}})();";
  [content addUserScript:[[WKUserScript alloc] initWithSource:bridge injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
  [content addScriptMessageHandler:self name:@"rsPrint"];
  [content addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"rsKeychain"];
  configuration.userContentController = content;
  return configuration;
}

- (NSMenuItem *)item:(NSString *)key action:(SEL)action keys:(NSString *)keys modifiers:(NSEventModifierFlags)modifiers {
  NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:RSText(key) action:action keyEquivalent:keys];
  item.keyEquivalentModifierMask = modifiers;
  return item;
}

- (NSMenu *)menuNamed:(NSString *)key inBar:(NSMenu *)bar {
  NSMenuItem *holder = [NSMenuItem new];
  NSMenu *menu = [[NSMenu alloc] initWithTitle:RSText(key)];
  holder.submenu = menu;
  [bar addItem:holder];
  return menu;
}

- (void)buildMenu {
  NSEventModifierFlags cmd = NSEventModifierFlagCommand;
  NSMenu *bar = [NSMenu new];
  NSMenu *app = [self menuNamed:@"menuAbout" inBar:bar];
  [app addItem:[self item:@"menuAbout" action:@selector(orderFrontStandardAboutPanel:) keys:@"" modifiers:0]];
  [app addItem:NSMenuItem.separatorItem];
  [app addItem:[self item:@"menuHide" action:@selector(hide:) keys:@"h" modifiers:cmd]];
  [app addItem:[self item:@"menuHideOthers" action:@selector(hideOtherApplications:) keys:@"h" modifiers:cmd | NSEventModifierFlagOption]];
  [app addItem:[self item:@"menuShowAll" action:@selector(unhideAllApplications:) keys:@"" modifiers:0]];
  [app addItem:NSMenuItem.separatorItem];
  [app addItem:[self item:@"menuQuit" action:@selector(terminate:) keys:@"q" modifiers:cmd]];

  NSMenu *file = [self menuNamed:@"menuFile" inBar:bar];
  [file addItem:[self item:@"menuClose" action:@selector(performClose:) keys:@"w" modifiers:cmd]];
  [file addItem:NSMenuItem.separatorItem];
  [file addItem:[self item:@"menuPrint" action:@selector(printStudioPage:) keys:@"p" modifiers:cmd]];

  NSMenu *edit = [self menuNamed:@"menuEdit" inBar:bar];
  [edit addItem:[self item:@"menuUndo" action:NSSelectorFromString(@"undo:") keys:@"z" modifiers:cmd]];
  [edit addItem:[self item:@"menuRedo" action:NSSelectorFromString(@"redo:") keys:@"z" modifiers:cmd | NSEventModifierFlagShift]];
  [edit addItem:NSMenuItem.separatorItem];
  [edit addItem:[self item:@"menuCut" action:@selector(cut:) keys:@"x" modifiers:cmd]];
  [edit addItem:[self item:@"menuCopy" action:@selector(copy:) keys:@"c" modifiers:cmd]];
  [edit addItem:[self item:@"menuPaste" action:@selector(paste:) keys:@"v" modifiers:cmd]];
  [edit addItem:[self item:@"menuSelectAll" action:@selector(selectAll:) keys:@"a" modifiers:cmd]];
  [edit addItem:NSMenuItem.separatorItem];
  NSMenuItem *find = [self item:@"menuFind" action:@selector(performTextFinderAction:) keys:@"f" modifiers:cmd];
  find.tag = NSTextFinderActionShowFindInterface;
  [edit addItem:find];

  NSMenu *view = [self menuNamed:@"menuView" inBar:bar];
  [view addItem:[self item:@"menuReload" action:@selector(reloadStudioPage:) keys:@"r" modifiers:cmd]];
  [view addItem:[self item:@"menuBack" action:@selector(goBack:) keys:@"[" modifiers:cmd]];
  [view addItem:[self item:@"menuForward" action:@selector(goForward:) keys:@"]" modifiers:cmd]];
  [view addItem:NSMenuItem.separatorItem];
  [view addItem:[self item:@"menuActualSize" action:@selector(actualSize:) keys:@"0" modifiers:cmd]];
  [view addItem:[self item:@"menuZoomIn" action:@selector(zoomIn:) keys:@"+" modifiers:cmd]];
  [view addItem:[self item:@"menuZoomOut" action:@selector(zoomOut:) keys:@"-" modifiers:cmd]];
  [view addItem:NSMenuItem.separatorItem];
  [view addItem:[self item:@"menuFullScreen" action:@selector(toggleFullScreen:) keys:@"f" modifiers:cmd | NSEventModifierFlagControl]];

  NSMenu *window = [self menuNamed:@"menuWindow" inBar:bar];
  [window addItem:[self item:@"menuMinimize" action:@selector(performMiniaturize:) keys:@"m" modifiers:cmd]];
  [window addItem:[self item:@"menuZoom" action:@selector(performZoom:) keys:@"" modifiers:0]];
  NSApp.windowsMenu = window;
  NSApp.mainMenu = bar;
}

- (RSWindowController *)current {
  for (RSWindowController *controller in _windows) if (controller.window.isKeyWindow) return controller;
  return _windows.firstObject;
}
- (void)printStudioPage:(id)sender { if (_origin) [[self current] print]; }
- (void)reloadStudioPage:(id)sender { if (_origin) [[self current].webView reload]; }
- (void)goBack:(id)sender { [[self current].webView goBack]; }
- (void)goForward:(id)sender { [[self current].webView goForward]; }
- (void)actualSize:(id)sender { [self current].webView.pageZoom = 1; }
- (void)zoomIn:(id)sender { WKWebView *w = [self current].webView; w.pageZoom = MIN(3, w.pageZoom + 0.1); }
- (void)zoomOut:(id)sender { WKWebView *w = [self current].webView; w.pageZoom = MAX(0.5, w.pageZoom - 0.1); }

- (void)showStartView {
  RSWindowController *main = _windows.firstObject;
  NSView *start = [[NSView alloc] initWithFrame:main.window.contentView.bounds];
  NSImageView *mark = [NSImageView imageViewWithImage:NSApp.applicationIconImage];
  mark.translatesAutoresizingMaskIntoConstraints = NO;
  NSTextField *label = [NSTextField labelWithString:RSText(@"starting")];
  label.translatesAutoresizingMaskIntoConstraints = NO;
  label.font = [NSFont systemFontOfSize:15 weight:NSFontWeightMedium];
  label.textColor = [NSColor colorWithSRGBRed:0x17/255.0 green:0x1C/255.0 blue:0x1A/255.0 alpha:1];
  label.alignment = NSTextAlignmentCenter;
  NSProgressIndicator *spinner = [NSProgressIndicator new];
  spinner.style = NSProgressIndicatorStyleSpinning;
  spinner.controlSize = NSControlSizeSmall;
  spinner.translatesAutoresizingMaskIntoConstraints = NO;
  // Reduced motion: keep a static indicator instead of a spinning one.
  if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) [spinner startAnimation:nil];
  for (NSView *v in @[mark, label, spinner]) [start addSubview:v];
  [NSLayoutConstraint activateConstraints:@[
    [mark.centerXAnchor constraintEqualToAnchor:start.centerXAnchor],
    [mark.centerYAnchor constraintEqualToAnchor:start.centerYAnchor constant:-48],
    [mark.widthAnchor constraintEqualToConstant:112], [mark.heightAnchor constraintEqualToConstant:112],
    [label.topAnchor constraintEqualToAnchor:mark.bottomAnchor constant:20],
    [label.centerXAnchor constraintEqualToAnchor:start.centerXAnchor],
    [spinner.topAnchor constraintEqualToAnchor:label.bottomAnchor constant:16],
    [spinner.centerXAnchor constraintEqualToAnchor:start.centerXAnchor],
  ]];
  label.accessibilityLabel = RSText(@"starting");
  _startView = start; _startLabel = label;
  main.window.contentView = start;
  [main.window makeKeyAndOrderFront:nil];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  _windows = [NSMutableArray new];
  [self buildMenu];
  [_windows addObject:[[RSWindowController alloc] initWithConfiguration:[self configuration] owner:self main:YES]];
  [self showStartView];
  [NSApp activate];
  [self startLauncher];
}

- (void)startLauncher {
  NSDictionary *info = NSBundle.mainBundle.infoDictionary;
  NSString *node = info[@"RSNodePath"], *root = info[@"RSApplicationRoot"], *data = info[@"RSDataRoot"];
  NSString *port = [info[@"RSPort"] description] ?: @"4317";
  NSString *script = [root stringByAppendingPathComponent:@"scripts/studio-app-launcher.mjs"];
  NSFileManager *files = NSFileManager.defaultManager;
  if (![files isExecutableFileAtPath:node]) { [self fail:@"NODE_VERSION"]; return; }
  if (![files fileExistsAtPath:script]) { [self fail:@"LAUNCHER_MISSING"]; return; }
  NSMutableDictionary *environment = [NSMutableDictionary new];
  for (NSString *key in @[@"HOME", @"USER", @"LOGNAME", @"TMPDIR", @"LANG"]) {
    NSString *value = NSProcessInfo.processInfo.environment[key];
    if (value) environment[key] = value;
  }
  environment[@"PATH"] = [NSString stringWithFormat:@"%@:/usr/bin:/bin:/usr/sbin:/sbin", node.stringByDeletingLastPathComponent];
  environment[@"RS_STUDIO_PORT"] = port;
  if (data.length) environment[@"RS_DATA_ROOT"] = data;
  NSTask *task = [NSTask new];
  task.executableURL = [NSURL fileURLWithPath:node];
  task.arguments = @[script];
  task.currentDirectoryURL = [NSURL fileURLWithPath:root];
  task.environment = environment;
  NSPipe *output = [NSPipe pipe], *input = [NSPipe pipe];
  task.standardOutput = output;
  task.standardError = NSFileHandle.fileHandleWithNullDevice;
  task.standardInput = input; // Kept open: EOF tells the launcher that the app is gone.
  _launcherOutput = [NSMutableString new];
  __weak RSAppDelegate *weakSelf = self;
  output.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle) {
    NSData *data = handle.availableData;
    if (data.length == 0) { handle.readabilityHandler = nil; return; }
    NSString *chunk = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
    dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf receive:chunk]; });
  };
  task.terminationHandler = ^(NSTask *finished) {
    dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf launcherExited:finished]; });
  };
  NSError *error = nil;
  if (![task launchAndReturnError:&error]) { [self fail:@"LAUNCHER_MISSING"]; return; }
  _launcher = task; _launcherInput = input;
}

- (void)receive:(NSString *)chunk {
  [_launcherOutput appendString:chunk];
  NSRange newline;
  while ((newline = [_launcherOutput rangeOfString:@"\n"]).location != NSNotFound) {
    NSString *line = [_launcherOutput substringToIndex:newline.location];
    [_launcherOutput deleteCharactersInRange:NSMakeRange(0, newline.location + 1)];
    NSArray<NSString *> *parts = [line componentsSeparatedByString:@" "];
    if (parts.count != 2) continue;
    if ([parts[0] isEqualToString:@"RS_READY"] || [parts[0] isEqualToString:@"RS_ATTACHED"]) {
      _ownsServer = [parts[0] isEqualToString:@"RS_READY"];
      [self open:parts[1]];
    } else if ([parts[0] isEqualToString:@"RS_ERROR"]) {
      [self fail:parts[1]];
    } else if ([parts[0] isEqualToString:@"RS_STOPPED"]) {
      [self serverStopped];
    }
  }
}

- (void)open:(NSString *)origin {
  NSURL *url = [NSURL URLWithString:origin];
  if (![url.host isEqualToString:@"127.0.0.1"]) { [self fail:@"NOT_LOOPBACK"]; return; }
  _origin = origin;
  RSWindowController *main = _windows.firstObject;
  if (!main) return;
  [main.webView loadRequest:[NSURLRequest requestWithURL:url]];
  [main show];
  _startView = nil;
}

- (void)launcherExited:(NSTask *)task {
  if (task != _launcher) return;
  _launcher = nil; _launcherInput = nil;
  if (_terminating) { [NSApp replyToApplicationShouldTerminate:YES]; return; }
  // Output and exit arrive on different queues: let the last protocol line land first.
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    if (self.launcher || self.terminating) return;
    // An attached launcher exits normally after RS_ATTACHED; an owned one only on failure.
    if (self.ownsServer && self.origin) [self serverStopped];
    else if (!self.origin && !self.failed) [self fail:@"generic"];
  });
}

- (void)serverStopped {
  if (_terminating) return;
  _origin = nil;
  NSAlert *alert = [NSAlert new];
  alert.alertStyle = NSAlertStyleCritical;
  alert.messageText = RSText(@"stoppedTitle");
  alert.informativeText = RSText(@"stoppedBody");
  [alert addButtonWithTitle:RSText(@"restart")];
  [alert addButtonWithTitle:RSText(@"quit")];
  if ([alert runModal] == NSAlertFirstButtonReturn) {
    for (RSWindowController *controller in [_windows copy]) if (controller != _windows.firstObject) [controller.window close];
    _failed = NO;
    [self showStartView];
    [self startLauncher];
  } else {
    [NSApp terminate:nil];
  }
}

- (void)fail:(NSString *)code {
  if (_terminating || _failed) return;
  _failed = YES;
  NSAlert *alert = [NSAlert new];
  alert.alertStyle = NSAlertStyleCritical;
  alert.messageText = RSText(@"errorTitle");
  alert.informativeText = [NSString stringWithFormat:@"%@\n\n%@\n%@: %@", RSText(code), RSText(@"contact"), RSText(@"code"), code];
  [alert addButtonWithTitle:RSText(@"quit")];
  [alert runModal];
  [NSApp terminate:nil];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return YES; }

- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)sender {
  if (!_launcher || !_launcher.isRunning) return NSTerminateNow;
  _terminating = YES;
  if (_startLabel) _startLabel.stringValue = RSText(@"stopping");
  [_launcher terminate]; // SIGTERM: the launcher stops the server and closes SQLite cleanly.
  NSTask *task = _launcher;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(30 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    if (task.isRunning) { kill(task.processIdentifier, SIGKILL); [NSApp replyToApplicationShouldTerminate:YES]; }
  });
  return NSTerminateLater;
}
@end

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    NSApplication *application = NSApplication.sharedApplication;
    application.activationPolicy = NSApplicationActivationPolicyRegular;
    RSAppDelegate *delegate = [RSAppDelegate new];
    application.delegate = delegate;
    [application run];
  }
  return 0;
}
