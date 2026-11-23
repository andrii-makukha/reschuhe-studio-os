#import <AppKit/AppKit.h>
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

static const NSUInteger maxBytes = 20 * 1024 * 1024;
static NSArray<NSString *> *originalTypes(void) {
    return @[@"public.heic", @"public.heif", @"public.jpeg", @"public.png"];
}

// Receive only a service delivery to this window. Never poll the system clipboard.
@interface CaptureView : NSView <NSServicesMenuRequestor>
@property BOOL delivered;
@end

@implementation CaptureView
- (BOOL)acceptsFirstResponder { return YES; }

- (id)validRequestorForSendType:(NSPasteboardType)send returnType:(NSPasteboardType)type {
    if (!self.delivered && !send && ([originalTypes() containsObject:type] || [type isEqual:NSPasteboardTypeTIFF])) return self;
    return [super validRequestorForSendType:send returnType:type];
}

- (BOOL)readSelectionFromPasteboard:(NSPasteboard *)board {
    if (self.delivered || [board.name isEqual:NSPasteboardNameGeneral]) return NO;
    NSString *type = [board availableTypeFromArray:originalTypes()];
    NSData *bytes = type ? [board dataForType:type] : nil;
    // Some macOS versions hand over a TIFF representation. Encode that single frame in memory.
    if (!type && [board availableTypeFromArray:@[NSPasteboardTypeTIFF]]) {
        NSData *tiff = [board dataForType:NSPasteboardTypeTIFF];
        if (!tiff.length || tiff.length > 128*1024*1024) exit(4);
        CGImageSourceRef src = CGImageSourceCreateWithData((__bridge CFDataRef)tiff, NULL);
        if (!src || CGImageSourceGetCount(src) != 1) exit(4);
        NSDictionary *props = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(src, 0, NULL));
        uint64_t width = [props[(__bridge NSString *)kCGImagePropertyPixelWidth] unsignedLongLongValue];
        uint64_t height = [props[(__bridge NSString *)kCGImagePropertyPixelHeight] unsignedLongLongValue];
        if (!width || !height || width > 50000000 / height) exit(4);
        NSMutableData *encoded = [NSMutableData data];
        CGImageDestinationRef dst = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)encoded, (__bridge CFStringRef)UTTypeJPEG.identifier, 1, NULL);
        if (!dst) exit(4);
        CGImageDestinationAddImageFromSource(dst,src,0,(__bridge CFDictionaryRef)@{(__bridge NSString *)kCGImageDestinationLossyCompressionQuality:@0.95});
        BOOL ok = CGImageDestinationFinalize(dst);
        CFRelease(dst); CFRelease(src);
        if (!ok) exit(4);
        bytes = encoded;
    }
    if (!bytes.length || bytes.length > maxBytes) exit(4);
    self.delivered = YES;
    [[NSFileHandle fileHandleWithStandardOutput] writeData:bytes];
    dispatch_async(dispatch_get_main_queue(), ^{ [NSApp terminate:nil]; });
    return YES;
}
@end

@interface VisitCamera : NSObject <NSApplicationDelegate,NSWindowDelegate>
@property BOOL russian;
@property(copy) NSString *context;
@property(strong) NSWindow *window;
@property(strong) CaptureView *receiver;
@end

@implementation VisitCamera
- (void)applicationWillFinishLaunching:(NSNotification *)notification {
    NSMenu *bar = [NSMenu new];
    NSMenuItem *application = [bar addItemWithTitle:@"ReSchuhe Studio" action:nil keyEquivalent:@""];
    application.submenu = [NSMenu new];
    [application.submenu addItemWithTitle:self.russian ? @"Закрыть" : @"Schließen" action:@selector(cancel:) keyEquivalent:@"q"].target = self;
    NSString *label = self.russian ? @"Камера" : @"Kamera";
    NSMenuItem *file = [bar addItemWithTitle:label action:nil keyEquivalent:@""];
    file.submenu = [[NSMenu alloc] initWithTitle:label];
    NSMenuItem *import = [file.submenu addItemWithTitle:label action:nil keyEquivalent:@""];
    import.identifier = NSMenuItemImportFromDeviceIdentifier;
    NSApp.mainMenu = bar;
}
- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,540,225)
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO];
    self.window.title = self.russian ? @"ReSchuhe Studio · Съёмка на iPhone" : @"ReSchuhe Studio · Aufnahme am iPhone";
    self.window.delegate = self;
    self.window.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace;
    self.receiver = [[CaptureView alloc] initWithFrame:NSMakeRect(0,0,540,225)];
    self.window.contentView = self.receiver;
    NSTextField *title = [NSTextField labelWithString:self.context];
    title.frame = NSMakeRect(22,169,496,34);
    title.font = [NSFont boldSystemFontOfSize:18];
    [self.receiver addSubview:title];
    NSString *hint = self.russian ? @"Выберите «Снять фото» у нужного iPhone. На телефоне нажмите затвор и подтвердите «Использовать фото»." : @"Beim gewünschten iPhone „Foto aufnehmen“ wählen. Auf dem iPhone auslösen und „Foto benutzen“ bestätigen.";
    NSTextField *instructions = [NSTextField wrappingLabelWithString:hint];
    instructions.frame = NSMakeRect(22,83,496,80);
    [self.receiver addSubview:instructions];
    NSButton *choose = [NSButton buttonWithTitle:self.russian ? @"Выбрать iPhone…" : @"iPhone auswählen …" target:self action:@selector(choose:)];
    choose.frame = NSMakeRect(18,24,236,40);
    [self.receiver addSubview:choose];
    NSButton *cancel = [NSButton buttonWithTitle:self.russian ? @"Отмена" : @"Abbrechen" target:self action:@selector(cancel:)];
    cancel.frame = NSMakeRect(387,24,132,40);
    cancel.keyEquivalent = @"\033";
    [self.receiver addSubview:cancel];
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [self.window makeFirstResponder:self.receiver];
    [NSApp activate];
    [self.window orderFrontRegardless];
}
- (void)choose:(NSButton *)button {
    [self.window makeFirstResponder:self.receiver];
    NSMenu *menu = [NSMenu new];
    [NSMenu popUpContextMenu:menu withEvent:NSApp.currentEvent forView:self.receiver];
}
- (void)cancel:(id)sender { exit(3); }
- (void)windowWillClose:(NSNotification *)notification { if (!self.receiver.delivered) exit(3); }
@end

int main(int argc,const char *argv[]) {
    @autoreleasepool {
        if (argc != 3) return 4;
        NSApplication *app=NSApplication.sharedApplication;
        __attribute__((objc_precise_lifetime)) VisitCamera *capture=[VisitCamera new];
        capture.russian=strcmp(argv[1],"ru")==0;
        capture.context=[NSString stringWithUTF8String:argv[2]];
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        app.delegate=capture;
        [app run];
        return capture.receiver.delivered ? 0 : 3;
    }
}
