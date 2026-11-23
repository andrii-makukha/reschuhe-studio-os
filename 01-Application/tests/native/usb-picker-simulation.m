// Compile only in an isolated acceptance copy. AppKit and the picker are real;
// the two Image Capture devices and the employee's native UI actions are simulated.
#define main studioProductionMain
#import "../../native/usb-photo.m"
#undef main

static void requireCondition(BOOL condition) {
    if (!condition) { fputs("USB picker acceptance assertion failed\n", stderr); exit(70); }
}

@interface TestFile : NSObject
@property(nonatomic,copy) NSString *name;
@property(nonatomic,copy) NSString *fixture;
@property(nonatomic,weak) id device;
@end
@implementation TestFile
- (BOOL)isKindOfClass:(Class)c { return c == ICCameraFile.class || [super isKindOfClass:c]; }
- (NSDate *)creationDate { return [NSDate dateWithTimeIntervalSince1970:0]; }
- (NSData *)original { return [NSData dataWithContentsOfFile:self.fixture]; }
- (off_t)fileSize { return (off_t)self.original.length; }
- (void)requestThumbnailDataWithOptions:(id)options completion:(void (^)(NSData *,NSError *))done { done(nil,nil); }
- (void)requestReadDataAtOffset:(off_t)offset length:(off_t)length completion:(void (^)(NSData *,NSError *))done {
    NSData *bytes = self.original;
    requireCondition(offset == 0 && length == (off_t)bytes.length && length > 0);
    dispatch_async(dispatch_get_main_queue(), ^{ done(bytes,nil); });
}
@end

@interface TestPhone : NSObject
@property NSInteger port;
@property(nonatomic,copy) NSArray *mediaFiles;
@property BOOL hasOpenSession;
@end
@implementation TestPhone
- (BOOL)isKindOfClass:(Class)c { return c == ICCameraDevice.class || [super isKindOfClass:c]; }
- (NSString *)name { return @"iPhone"; }
- (int)usbLocationID { return (int)self.port; }
- (NSString *)transportType { return ICTransportTypeUSB; }
- (NSUInteger)contentCatalogPercentCompleted { return 100; }
- (void)requestOpenSessionWithOptions:(id)options completion:(void (^)(NSError *))done { self.hasOpenSession = YES; done(nil); }
- (void)requestCloseSessionWithOptions:(id)options completion:(void (^)(NSError *))done { self.hasOpenSession = NO; done(nil); }
@end

static TestPhone *phone(NSString *visit, NSInteger port) {
    TestPhone *source = [TestPhone new];
    source.port = port;
    NSMutableArray *files = [NSMutableArray array];
    for (NSString *stage in @[@"before",@"after"]) {
        TestFile *file = [TestFile new];
        file.device = source;
        file.name = [stage isEqual:@"before"] ? @"IMG_0001.HEIC" : @"IMG_0002.HEIC";
        file.fixture = [NSString stringWithFormat:@"tests/fixtures/passport/%@-%@.heic",visit,stage];
        [files addObject:file];
    }
    source.mediaFiles = files;
    return source;
}

static void afterSelection(void (^step)(void)) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 80 * NSEC_PER_MSEC), dispatch_get_main_queue(), step);
}

@interface SimulatedSelection : PhotoPicker
@end
@implementation SimulatedSelection
- (void)choosePhone:(TestPhone *)phone {
    [self.sources selectItem:[self itemForDevice:(id)phone]];
    [NSApp sendAction:self.sources.action to:self.sources.target from:self.sources];
}
- (void)startBrowsing {
    [self.window orderOut:nil];
    self.browser = [ICDeviceBrowser new]; // Delegate callbacks below simulate discovery without starting a hardware scan.
    NSString *testRoot = NSProcessInfo.processInfo.environment[@"RS_DATA_ROOT"];
    requireCondition([testRoot.pathComponents containsObject:@".test-work"]);
    NSData *bytes = [NSData dataWithContentsOfFile:[testRoot stringByAppendingPathComponent:@"usb-test-selection.json"]];
    NSDictionary *plan = bytes ? [NSJSONSerialization JSONObjectWithData:bytes options:0 error:NULL] : nil;
    NSInteger choice = [plan[@"source"] integerValue];
    NSString *stage = plan[@"stage"];
    requireCondition((choice == 1 || choice == 2) && ([@[@"before",@"after"] containsObject:stage]));
    TestPhone *first = phone(@"first",0x01010000), *second = phone(@"second",0x01020000);
    [self deviceBrowser:self.browser didAddDevice:(id)first moreComing:YES];
    [self deviceBrowser:self.browser didAddDevice:(id)second moreComing:NO];
    requireCondition(self.sources.numberOfItems == 3 && !self.camera && !self.choose.enabled);
    requireCondition(![[self itemForDevice:(id)first].title isEqual:[self itemForDevice:(id)second].title]);
    TestPhone *target = choice == 1 ? first : second, *other = choice == 1 ? second : first;
    [self choosePhone:other];
    afterSelection(^{
        [self.table selectRowIndexes:[NSIndexSet indexSetWithIndex:0] byExtendingSelection:NO];
        requireCondition(self.choose.enabled);
        [self deviceBrowser:self.browser didRemoveDevice:(id)other moreGoing:NO];
        requireCondition(!self.camera && !self.files.count && !self.choose.enabled && self.table.selectedRow == -1);
        [self deviceBrowser:self.browser didAddDevice:(id)other moreComing:NO];
        requireCondition(!self.camera && self.sources.selectedItem.representedObject == nil);
        [self choosePhone:other];
        afterSelection(^{
            [self.table selectRowIndexes:[NSIndexSet indexSetWithIndex:1] byExtendingSelection:NO];
            [self choosePhone:target];
            requireCondition(!self.choose.enabled && !self.preview.image && self.table.selectedRow == -1);
            [self choosePhone:other];
            [self choosePhone:target]; // Switch back while the previous session is still closing.
            afterSelection(^{
                requireCondition(self.files.count == 2 && !self.choose.enabled);
                NSUInteger row = [stage isEqual:@"before"] ? 0 : 1;
                [self.table selectRowIndexes:[NSIndexSet indexSetWithIndex:row] byExtendingSelection:NO];
                requireCondition(self.choose.enabled && [self selectedFile].device == (id)target);
                [self.choose performClick:nil];
                if ([plan[@"disconnect"] boolValue]) [self deviceBrowser:self.browser didRemoveDevice:(id)target moreGoing:NO];
            });
        });
    });
}
@end

int main(int argc,const char *argv[]) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        __attribute__((objc_precise_lifetime)) SimulatedSelection *picker = [SimulatedSelection new];
        picker.russian = argc == 2 && strcmp(argv[1],"ru") == 0;
        [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
        app.delegate = picker;
        [app run];
        return 3;
    }
}
