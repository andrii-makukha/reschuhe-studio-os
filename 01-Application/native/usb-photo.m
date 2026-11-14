// The picker runs on the studio Mac. The browser receives only the upload receipt.
#import <AppKit/AppKit.h>
#import <ImageCaptureCore/ImageCaptureCore.h>
#import <Quartz/Quartz.h>

@interface PhotoPicker : NSObject <NSApplicationDelegate, NSWindowDelegate, IKDeviceBrowserViewDelegate, NSTableViewDataSource, NSTableViewDelegate>
@property(nonatomic,strong) NSWindow *window;
@property(nonatomic,strong) IKDeviceBrowserView *devices;
@property(nonatomic,strong) NSTableView *table;
@property(nonatomic,strong) NSImageView *preview;
@property(nonatomic,strong) NSButton *choose;
@property(nonatomic,strong) NSTextField *status;
@property(nonatomic,strong) ICCameraDevice *camera;
@property(nonatomic,copy) NSArray<ICCameraFile *> *files;
@property(nonatomic,strong) NSTimer *refresh;
@property NSInteger generation;
@property BOOL russian;
@property BOOL reading;
@end

@implementation PhotoPicker
- (NSString *)de:(NSString *)de ru:(NSString *)ru { return self.russian ? ru : de; }

- (void)applicationDidFinishLaunching:(NSNotification *)event {
    NSRect frame = NSMakeRect(0, 0, 780, 450);
    self.window = [[NSWindow alloc] initWithContentRect:frame
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO];
    self.window.title = [self de:@"ReSchuhe Atelier · Original vom Gerät" ru:@"ReSchuhe Atelier · Оригинал с устройства"];
    self.window.delegate = self;
    NSView *content = self.window.contentView;
    self.devices = [[IKDeviceBrowserView alloc] initWithFrame:NSMakeRect(16, 80, 188, 310)];
    self.devices.displaysNetworkCameras = NO;
    self.devices.displaysNetworkScanners = NO;
    self.devices.displaysLocalScanners = NO;
    self.devices.displaysLocalCameras = YES;
    self.devices.delegate = self;
    [content addSubview:self.devices];

    self.status = [NSTextField wrappingLabelWithString:[self de:@"iPhone oder iPad per USB anschließen, entsperren und diesem Mac vertrauen."
                                                           ru:@"Подключите iPhone или iPad по USB, разблокируйте и подтвердите доверие к Mac."]];
    self.status.frame = NSMakeRect(18, 394, 746, 40);
    [content addSubview:self.status];
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(216,80,255,310)];
    self.table = [[NSTableView alloc] initWithFrame:scroll.bounds];
    NSTableColumn *column = [[NSTableColumn alloc] initWithIdentifier:@"photos"];
    column.title = [self de:@"HEIC-Originale" ru:@"Оригиналы HEIC"];
    column.width = 235;
    [self.table addTableColumn:column];
    self.table.dataSource = self;
    self.table.delegate = self;
    self.table.allowsMultipleSelection = NO;
    scroll.documentView = self.table;
    scroll.hasVerticalScroller = YES;
    [content addSubview:scroll];
    self.preview = [[NSImageView alloc] initWithFrame:NSMakeRect(485,80,275,310)];
    self.preview.imageScaling = NSImageScaleProportionallyUpOrDown;
    [content addSubview:self.preview];
    NSButton *cancel = [NSButton buttonWithTitle:[self de:@"Abbrechen" ru:@"Отмена"] target:self action:@selector(cancel:)];
    cancel.frame = NSMakeRect(14,18,130,38);
    cancel.keyEquivalent = @"\033";
    [content addSubview:cancel];
    self.choose = [NSButton buttonWithTitle:[self de:@"Original übernehmen" ru:@"Загрузить оригинал"] target:self action:@selector(importFile:)];
    self.choose.frame = NSMakeRect(535,18,225,38);
    self.choose.keyEquivalent = @"\r";
    self.choose.enabled = NO;
    [content addSubview:self.choose];
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activate];
}

- (void)deviceBrowserView:(IKDeviceBrowserView *)view selectionDidChange:(ICDevice *)device {
    self.generation++;
    [self.refresh invalidate];
    self.refresh = nil;
    self.files = @[];
    self.preview.image = nil;
    self.choose.enabled = NO;
    [self.table reloadData];
    ICCameraDevice *previous = self.camera;
    self.camera = nil;
    if (previous.hasOpenSession) [previous requestCloseSession];
    if (self.reading) exit(2);
    if (![device isKindOfClass:ICCameraDevice.class] || ![device.transportType isEqual:ICTransportTypeUSB]) return;
    ICCameraDevice *camera = (ICCameraDevice *)device;
    self.camera = camera;
    self.status.stringValue = [self de:@"Gerät entsperren. Beim USB-Transfer „Originale behalten“ wählen."
                                    ru:@"Разблокируйте устройство. Для передачи по USB выберите «Переносить оригиналы»."];
    [camera requestOpenSessionWithOptions:nil completion:^(NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self.camera != camera) return;
            if (error) { self.status.stringValue = [self de:@"Kein Zugriff. Gerät entsperren und die Verbindung erneut wählen."
                                                        ru:@"Нет доступа. Разблокируйте устройство и выберите его снова."]; return; }
            [self reloadFiles];
            self.refresh = [NSTimer scheduledTimerWithTimeInterval:1 repeats:YES block:^(NSTimer *timer) { [self reloadFiles]; }];
        });
    }];
}

- (void)reloadFiles {
    if (self.reading) return;
    NSMutableArray<ICCameraFile *> *files = [NSMutableArray array];
    for (ICCameraItem *item in self.camera.mediaFiles) {
        if (![item isKindOfClass:ICCameraFile.class]) continue;
        ICCameraFile *file = (ICCameraFile *)item;
        NSString *ext = file.name.pathExtension.lowercaseString;
        if (([ext isEqual:@"heic"] || [ext isEqual:@"heif"]) && file.fileSize > 0 && file.fileSize <= 20 * 1024 * 1024) [files addObject:file];
    }
    [files sortUsingDescriptors:@[[NSSortDescriptor sortDescriptorWithKey:@"creationDate" ascending:NO],
                                  [NSSortDescriptor sortDescriptorWithKey:@"name" ascending:YES]]];
    if (![files isEqualToArray:self.files]) {
        ICCameraFile *selected = [self selectedFile];
        self.files = files;
        [self.table reloadData];
        NSUInteger row = selected ? [files indexOfObject:selected] : NSNotFound;
        if (row != NSNotFound) [self.table selectRowIndexes:[NSIndexSet indexSetWithIndex:row] byExtendingSelection:NO];
        else { [self.table deselectAll:nil]; self.preview.image = nil; self.choose.enabled = NO; }
    }
    if (self.camera.contentCatalogPercentCompleted >= 100) [self.refresh invalidate];
    if (!files.count && self.camera.contentCatalogPercentCompleted >= 100)
        self.status.stringValue = [self de:@"Keine HEIC-Originale bis 20 MiB. Am Gerät: Fotos → Übertragung → Originale behalten."
                                        ru:@"Не найдено HEIC до 20 МиБ. На устройстве откройте настройки «Фото» и выберите передачу оригиналов."];
}
- (ICCameraFile *)selectedFile {
    NSInteger row = self.table.selectedRow;
    return row >= 0 && (NSUInteger)row < self.files.count ? self.files[row] : nil;
}
- (NSInteger)numberOfRowsInTableView:(NSTableView *)table { return self.files.count; }
- (id)tableView:(NSTableView *)table objectValueForTableColumn:(NSTableColumn *)column row:(NSInteger)row { return self.files[row].name; }
- (void)tableViewSelectionDidChange:(NSNotification *)notification {
    ICCameraFile *file = [self selectedFile];
    self.preview.image = nil;
    self.choose.enabled = file != nil && !self.reading;
    NSInteger generation = ++self.generation;
    [file requestThumbnailDataWithOptions:nil completion:^(NSData *data, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self.generation == generation && data && !error) self.preview.image = [[NSImage alloc] initWithData:data];
        });
    }];
}

- (void)importFile:(id)sender {
    ICCameraFile *file = [self selectedFile];
    if (!file || self.reading) return;
    self.reading = YES;
    self.choose.enabled = NO;
    self.table.enabled = NO;
    off_t length = file.fileSize;
    if (length <= 0 || length > 20 * 1024 * 1024) exit(4);
    [file requestReadDataAtOffset:0 length:length completion:^(NSData *bytes,NSError *error) {
        if (error || bytes.length != (NSUInteger)length) exit(2);
        [[NSFileHandle fileHandleWithStandardOutput] writeData:bytes];
        exit(0);
    }];
}
- (void)cancel:(id)sender { exit(3); }
- (void)windowWillClose:(NSNotification *)notification { exit(3); }
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        __attribute__((objc_precise_lifetime)) PhotoPicker *picker = [PhotoPicker new];
        picker.russian = argc == 2 && strcmp(argv[1],"ru") == 0;
        [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
        app.delegate = picker;
        [app run];
        return 3;
    }
}
