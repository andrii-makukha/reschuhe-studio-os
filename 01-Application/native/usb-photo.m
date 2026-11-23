// The picker runs on the studio Mac. The browser receives only the upload receipt.
#import <AppKit/AppKit.h>
#import <ImageCaptureCore/ImageCaptureCore.h>

@interface PhotoPicker : NSObject <NSApplicationDelegate, NSWindowDelegate, ICDeviceBrowserDelegate, NSTableViewDataSource, NSTableViewDelegate>
@property(nonatomic,strong) NSWindow *window;
@property(nonatomic,strong) ICDeviceBrowser *browser;
@property(nonatomic,strong) NSPopUpButton *sources;
@property NSInteger nextSourceNumber;
@property(nonatomic,strong) ICCameraDevice *openCamera;
@property(nonatomic,strong) ICCameraDevice *transitionCamera;
@property NSInteger transitionGeneration;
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
    self.window.title = [self de:@"ReSchuhe Studio · Original vom Gerät" ru:@"ReSchuhe Studio · Оригинал с устройства"];
    self.window.delegate = self;
    NSView *content = self.window.contentView;
    self.window.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace;
    NSString *label = [self de:@"USB-Gerät" ru:@"Устройство USB"];
    NSTextField *sourceLabel = [NSTextField labelWithString:label];
    sourceLabel.frame = NSMakeRect(18, 415, 130, 22);
    [content addSubview:sourceLabel];
    self.sources = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(150, 409, 610, 32) pullsDown:NO];
    [self.sources setAccessibilityLabel:label];
    [self.sources addItemWithTitle:[self de:@"Gerät auswählen …" ru:@"Выберите устройство…"]];
    self.sources.menu.autoenablesItems = NO;
    [self.sources itemAtIndex:0].enabled = NO;
    self.sources.target = self;
    self.sources.action = @selector(selectSource:);
    [content addSubview:self.sources];

    self.status = [NSTextField wrappingLabelWithString:[self de:@"iPhone oder iPad per USB anschließen, entsperren und diesem Mac vertrauen."
                                                           ru:@"Подключите iPhone или iPad по USB, разблокируйте и подтвердите доверие к Mac."]];
    self.status.frame = NSMakeRect(18, 349, 746, 48);
    [content addSubview:self.status];
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(18,75,330,265)];
    self.table = [[NSTableView alloc] initWithFrame:scroll.bounds];
    NSTableColumn *column = [[NSTableColumn alloc] initWithIdentifier:@"photos"];
    column.title = [self de:@"HEIC-Originale" ru:@"Оригиналы HEIC"];
    column.width = 306;
    [self.table addTableColumn:column];
    self.table.dataSource = self;
    self.table.delegate = self;
    self.table.allowsMultipleSelection = NO;
    scroll.documentView = self.table;
    scroll.hasVerticalScroller = YES;
    [content addSubview:scroll];
    self.preview = [[NSImageView alloc] initWithFrame:NSMakeRect(364,75,396,265)];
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
    [self.window orderFrontRegardless];
    [self startBrowsing];
}

- (void)startBrowsing {
    self.browser = [ICDeviceBrowser new];
    self.browser.browsedDeviceTypeMask = (ICDeviceTypeMask)(ICDeviceTypeMaskCamera | ICDeviceLocationTypeMaskLocal);
    self.browser.delegate = self;
    [self.browser start];
}

- (NSMenuItem *)itemForDevice:(ICDevice *)device {
    for (NSMenuItem *item in self.sources.itemArray) {
        if (item.representedObject == device) return item;
    }
    return nil;
}

- (void)deviceBrowser:(ICDeviceBrowser *)browser didAddDevice:(ICDevice *)device moreComing:(BOOL)more {
    if (![device isKindOfClass:ICCameraDevice.class] || ![device.transportType isEqual:ICTransportTypeUSB] ||
        [self itemForDevice:device]) return;
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:@"" action:nil keyEquivalent:@""];
    item.tag = ++self.nextSourceNumber;
    item.representedObject = device;
    [self.sources.menu addItem:item];
    [self deviceBrowser:browser deviceDidChangeName:device];
    if (!self.camera) self.status.stringValue = [self de:@"Gerät oben auswählen. Erst dann werden seine HEIC-Fotos angezeigt."
                                                     ru:@"Выберите телефон в списке выше, чтобы увидеть его снимки HEIC."];
}

- (void)deviceBrowser:(ICDeviceBrowser *)browser deviceDidChangeName:(ICDevice *)device {
    NSMenuItem *item = [self itemForDevice:device];
    if (!item) return;
    NSString *name = device.name.length ? device.name : [self de:@"Kamera" ru:@"Камера"];
    NSString *port = device.usbLocationID ? [NSString stringWithFormat:@" · USB %08X", (unsigned)device.usbLocationID] : @"";
    item.title = [NSString stringWithFormat:@"%@ · #%ld%@", name, (long)item.tag, port];
}

- (void)deviceBrowser:(ICDeviceBrowser *)browser didRemoveDevice:(ICDevice *)device moreGoing:(BOOL)more {
    NSMenuItem *item = [self itemForDevice:device];
    if (!item) return;
    BOOL selected = self.camera == device;
    if (selected && self.reading) exit(2);
    if (self.transitionCamera == device) {
        ++self.transitionGeneration;
        self.transitionCamera = nil;
    }
    if (self.openCamera == device) self.openCamera = nil;
    if (selected) [self.sources selectItemAtIndex:0];
    [self.sources.menu removeItem:item];
    if (selected) {
        [self selectSource:self.sources];
        self.status.stringValue = [self de:@"Das gewählte Gerät wurde getrennt. Bitte erneut auswählen."
                                        ru:@"Выбранное устройство отключено. Выберите телефон заново."];
    } else if (self.camera != self.openCamera) [self synchronizeSession];
}

- (void)selectSource:(id)sender {
    ICDevice *device = self.sources.selectedItem.representedObject;
    if (self.reading) return;
    self.generation++;
    [self.refresh invalidate];
    self.refresh = nil;
    self.files = @[];
    self.preview.image = nil;
    self.choose.enabled = NO;
    [self.table deselectAll:nil];
    [self.table reloadData];
    self.camera = [device isKindOfClass:ICCameraDevice.class] && [device.transportType isEqual:ICTransportTypeUSB] ? (ICCameraDevice *)device : nil;
    if (self.camera) self.status.stringValue = [self de:@"Gerät entsperren. Beim USB-Transfer „Originale behalten“ wählen."
                                                    ru:@"Разблокируйте устройство. Для передачи по USB выберите «Переносить оригиналы»."];
    [self synchronizeSession];
}

// Close and open serially, including when the employee switches A → B → A during a callback.
- (void)synchronizeSession {
    if (self.transitionCamera) return;
    ICCameraDevice *desired = self.camera;
    if (self.openCamera && self.openCamera != desired) {
        ICCameraDevice *previous = self.openCamera;
        self.openCamera = nil;
        if (previous.hasOpenSession && [self itemForDevice:previous]) {
            self.transitionCamera = previous;
            NSInteger generation = ++self.transitionGeneration;
            [previous requestCloseSessionWithOptions:nil completion:^(NSError *error) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (generation != self.transitionGeneration) return;
                    self.transitionCamera = nil;
                    [self synchronizeSession];
                });
            }];
            return;
        }
    }
    if (!desired) return;
    if (desired != self.openCamera) {
        self.transitionCamera = desired;
        NSInteger generation = ++self.transitionGeneration;
        [desired requestOpenSessionWithOptions:nil completion:^(NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (generation != self.transitionGeneration) return;
                self.transitionCamera = nil;
                if (!error || desired.hasOpenSession) self.openCamera = desired;
                else if (desired == self.camera) {
                    self.status.stringValue = [self de:@"Kein Zugriff. Gerät entsperren und erneut auswählen."
                                                    ru:@"Нет доступа. Разблокируйте устройство и выберите его снова."];
                    return;
                }
                [self synchronizeSession];
            });
        }];
        return;
    }
    [self reloadFiles];
    [self.refresh invalidate];
    if (desired.contentCatalogPercentCompleted < 100)
        self.refresh = [NSTimer scheduledTimerWithTimeInterval:1 repeats:YES block:^(NSTimer *timer) { [self reloadFiles]; }];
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
    ICCameraDevice *source = self.camera;
    if (!file || !source || self.reading || self.sources.selectedItem.representedObject != source ||
        (file.device && file.device != source) || [source.mediaFiles indexOfObjectIdenticalTo:file] == NSNotFound) return;
    self.reading = YES;
    self.choose.enabled = NO;
    self.table.enabled = NO;
    self.sources.enabled = NO;
    off_t length = file.fileSize;
    if (length <= 0 || length > 20 * 1024 * 1024) exit(4);
    [file requestReadDataAtOffset:0 length:length completion:^(NSData *bytes,NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (error || bytes.length != (NSUInteger)length || self.camera != source ||
                self.sources.selectedItem.representedObject != source || ![self itemForDevice:source]) exit(2);
            [[NSFileHandle fileHandleWithStandardOutput] writeData:bytes];
            exit(0);
        });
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
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        app.delegate = picker;
        [app run];
        return 3;
    }
}
