// Exercise the real Continuity Camera receiver. Only the phone and the macOS service are simulated.
#define main studioProductionMain
#import "../../native/visit-camera.m"
#undef main

static NSData *exposeFrame(NSInteger phone, BOOL after) {
    NSBitmapImageRep *sensor = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:560
        pixelsHigh:560 bitsPerSample:8 samplesPerPixel:3 hasAlpha:NO isPlanar:NO
        colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:24];
    const unsigned char colors[2][2][3] = {{{42,111,81},{205,144,53}},{{37,94,164},{163,58,102}}};
    for (NSInteger y=0;y<560;y++) {
        unsigned char *row=sensor.bitmapData+y*sensor.bytesPerRow;
        for (NSInteger x=0;x<560;x++) memcpy(row+x*3,colors[phone-1][after],3);
    }
    return [sensor representationUsingType:NSBitmapImageFileTypeJPEG properties:@{NSImageCompressionFactor:@0.95}];
}

int main(int argc,const char *argv[]) {
    @autoreleasepool {
        NSString *root=NSProcessInfo.processInfo.environment[@"RS_DATA_ROOT"];
        if (argc!=3 || ![root.pathComponents containsObject:@".test-work"]) return 70;
        NSData *planData=[NSData dataWithContentsOfFile:[root stringByAppendingPathComponent:@"capture-plan.json"]];
        if (!planData) return 70;
        NSDictionary *plan=[NSJSONSerialization JSONObjectWithData:planData options:0 error:NULL];
        NSInteger phone=[plan[@"phone"] integerValue];
        NSString *stage=plan[@"stage"];
        if ((phone!=1 && phone!=2) || ![@[@"before",@"after"] containsObject:stage]) return 70;
        if (![plan[@"context"] isEqual:[NSString stringWithUTF8String:argv[2]]]) return 70;
        if ([plan[@"action"] isEqual:@"disconnect"]) return 2;
        if ([plan[@"action"] isEqual:@"cancel"]) return 3;
        if (![plan[@"action"] isEqual:@"shutter"]) return 70;
        [NSApplication sharedApplication];
        NSImage *card=visitCardImage([NSString stringWithUTF8String:argv[2]],strcmp(argv[1],"ru")==0);
        if (!card || card.size.width>220 || card.size.height>220) return 70;
        NSData *bitmap=card.TIFFRepresentation;
        CIImage *qr=[CIImage imageWithData:bitmap];
        CIDetector *reader=[CIDetector detectorOfType:CIDetectorTypeQRCode context:nil
            options:@{CIDetectorAccuracy:CIDetectorAccuracyHigh}];
        CIQRCodeFeature *decoded=(CIQRCodeFeature *)[reader featuresInImage:qr].firstObject;
        if (!decoded.messageString || ![decoded.messageString isEqual:plan[@"card"]]) return 70;
        NSData *png=[[NSBitmapImageRep imageRepWithData:bitmap] representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        NSString *cardName=[NSString stringWithFormat:@"card-%ld-%@.png",(long)phone,stage];
        if (![png writeToFile:[root stringByAppendingPathComponent:cardName] atomically:YES]) return 70;
        CaptureView *receiver=[CaptureView new];
        NSPasteboard *delivery=[NSPasteboard pasteboardWithUniqueName];
        NSData *frame=exposeFrame(phone,[stage isEqual:@"after"]);
        if (![delivery setData:frame forType:@"public.jpeg"]) return 70;
        if ([receiver validRequestorForSendType:nil returnType:@"public.jpeg"] ||
            [receiver readSelectionFromPasteboard:delivery]) return 70;
        receiver.cardConfirmed=YES;
        if (![receiver validRequestorForSendType:nil returnType:@"public.jpeg"]) return 70;
        NSString *reference=[NSString stringWithFormat:@"camera-%ld-%@.jpg",(long)phone,stage];
        if (![frame writeToFile:[root stringByAppendingPathComponent:reference] atomically:YES]) return 70;
        BOOL received=[receiver readSelectionFromPasteboard:delivery];
        [delivery releaseGlobally];
        return received ? 0 : 70;
    }
}
