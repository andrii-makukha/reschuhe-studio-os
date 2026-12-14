#import <AppKit/AppKit.h>
#import <ImageIO/ImageIO.h>
#import <CoreImage/CoreImage.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

static const NSUInteger maxBytes = 20 * 1024 * 1024;
static NSArray<NSString *> *originalTypes(void) {
    return @[@"public.heic", @"public.heif", @"public.jpeg", @"public.png"];
}

// The phone reads a local text card optically. No account, address, token or URL travels in the QR.
static NSImage *visitCardImage(NSString *context, BOOL russian) {
    NSArray<NSString *> *parts = [context componentsSeparatedByString:@" · "];
    // A visit of the AS passport names pair · order · stage; an intake (F65, no order number yet) names intake · pair.
    if (parts.count != 3 && parts.count != 2) return nil;
    NSString *card = parts.count == 2 ? [NSString stringWithFormat:@"ReSchuhe Studio\n\n%@\n%@", parts[0], parts[1]]
      : [NSString stringWithFormat:russian
        ? @"ReSchuhe Studio\n\nПара: %@\nЗаказ: %@\nЭтап: %@"
        : @"ReSchuhe Studio\n\nPaar: %@\nAuftrag: %@\nPhase: %@", parts[0],parts[1],parts[2]];
    CIFilter *qr = [CIFilter filterWithName:@"CIQRCodeGenerator"];
    [qr setValue:[card dataUsingEncoding:NSUTF8StringEncoding] forKey:@"inputMessage"];
    [qr setValue:@"M" forKey:@"inputCorrectionLevel"];
    CIImage *symbol = qr.outputImage;
    if (!symbol) return nil;
    // Four white modules on every side. Integer scaling keeps edges crisp on the Mac display.
    CGRect bounds = CGRectInset(symbol.extent,-4,-4);
    CIImage *white = [[CIImage imageWithColor:CIColor.whiteColor] imageByCroppingToRect:bounds];
    CIImage *image = [[symbol imageByCompositingOverImage:white] imageByApplyingTransform:CGAffineTransformMakeScale(4,4)];
    CGImageRef rendered = [[CIContext contextWithOptions:nil] createCGImage:image fromRect:image.extent];
    if (!rendered) return nil;
    NSImage *result = [[NSImage alloc] initWithCGImage:rendered size:image.extent.size];
    CGImageRelease(rendered);
    return result;
}

// Receive only a service delivery to this window. Never poll the system clipboard.
@interface CaptureView : NSView <NSServicesMenuRequestor>
@property BOOL delivered;
@property BOOL cardConfirmed;
@end

@implementation CaptureView
- (BOOL)acceptsFirstResponder { return YES; }

- (id)validRequestorForSendType:(NSPasteboardType)send returnType:(NSPasteboardType)type {
    if (!self.cardConfirmed) return nil;
    if (!self.delivered && !send && ([originalTypes() containsObject:type] || [type isEqual:NSPasteboardTypeTIFF])) return self;
    return [super validRequestorForSendType:send returnType:type];
}

- (BOOL)readSelectionFromPasteboard:(NSPasteboard *)board {
    if (!self.cardConfirmed || self.delivered || [board.name isEqual:NSPasteboardNameGeneral]) return NO;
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
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,640,335)
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO];
    self.window.title = self.russian ? @"ReSchuhe Studio · Съёмка на iPhone" : @"ReSchuhe Studio · Aufnahme am iPhone";
    self.window.delegate = self;
    // The browser can occupy a full-screen Space while this helper launches in another one.
    self.window.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
    self.window.level = NSFloatingWindowLevel;
    self.receiver = [[CaptureView alloc] initWithFrame:NSMakeRect(0,0,640,335)];
    self.window.contentView = self.receiver;
    NSTextField *title = [NSTextField labelWithString:self.context];
    title.frame = NSMakeRect(22,279,596,34);
    title.font = [NSFont boldSystemFontOfSize:18];
    [self.receiver addSubview:title];
    NSImageView *card = [[NSImageView alloc] initWithFrame:NSMakeRect(18,50,220,220)];
    card.image = visitCardImage(self.context,self.russian);
    if (!card.image) exit(5); // the window cannot start: not a photo problem
    card.imageScaling = NSImageScaleNone;
    card.toolTip = self.context;
    [self.receiver addSubview:card];
    NSString *hint = self.russian
        ? @"Откройте команду ReSchuhe Studio на iPhone и наведите камеру на QR. Сверьте пару, заказ и этап на телефоне. Закройте карточку, затем выберите этот же iPhone для съёмки."
        : @"Auf dem iPhone den Kurzbefehl ReSchuhe Studio öffnen und den QR-Code scannen. Paar, Auftrag und Phase am iPhone prüfen. Karte schließen und dasselbe iPhone für die Aufnahme auswählen.";
    NSTextField *instructions = [NSTextField wrappingLabelWithString:hint];
    instructions.frame = NSMakeRect(255,84,357,162);
    instructions.font = [NSFont systemFontOfSize:16];
    [self.receiver addSubview:instructions];
    NSButton *choose = [NSButton buttonWithTitle:self.russian ? @"Карточка сверена · выбрать iPhone…" : @"Karte geprüft · iPhone auswählen …" target:self action:@selector(choose:)];
    choose.frame = NSMakeRect(16,11,330,37);
    [self.receiver addSubview:choose];
    NSButton *cancel = [NSButton buttonWithTitle:self.russian ? @"Отмена" : @"Abbrechen" target:self action:@selector(cancel:)];
    cancel.frame = NSMakeRect(488,11,132,37);
    cancel.keyEquivalent = @"\033";
    [self.receiver addSubview:cancel];
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [self.window makeFirstResponder:self.receiver];
    [NSApp activate];
    [self.window orderFrontRegardless];
}
- (void)choose:(NSButton *)button {
    self.receiver.cardConfirmed = YES;
    [self.window makeFirstResponder:self.receiver];
    NSMenu *menu = [NSMenu new];
    [NSMenu popUpContextMenu:menu withEvent:NSApp.currentEvent forView:self.receiver];
}
- (void)cancel:(id)sender { exit(3); }
- (void)windowWillClose:(NSNotification *)notification { if (!self.receiver.delivered) exit(3); }
@end

int main(int argc,const char *argv[]) {
    @autoreleasepool {
        // Exit codes: 0 photo delivered, 3 cancelled, 4 the photo is unreadable, 5 the camera window cannot start.
        // `--check <label>` builds the QR card of a label and exits without a window (tests, release checks).
        if (argc == 3 && strcmp(argv[1],"--check")==0) return visitCardImage([NSString stringWithUTF8String:argv[2]],NO) ? 0 : 5;
        if (argc != 3) return 5;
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
