#import <Foundation/Foundation.h>
#import <Security/Security.h>

// The password is passed only over the private pipes to this process. A metadata
// lookup reads the generic attributes of the item, without requesting its secret.
int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc != 3) return 2;
    NSString *operation = [NSString stringWithUTF8String:argv[1]];
    NSString *account = [NSString stringWithUTF8String:argv[2]];
    if (![[NSUUID alloc] initWithUUIDString:account]) return 2;
    NSMutableDictionary *query = [@{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService:@"de.reschuhe.studio.document-mail",
      (__bridge id)kSecAttrAccount:account} mutableCopy];
    if ([operation isEqual:@"save"]) {
      NSData *input = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
      NSDictionary *json = [NSJSONSerialization JSONObjectWithData:input options:0 error:NULL];
      if (![json isKindOfClass:NSDictionary.class] || ![json[@"profile"] isKindOfClass:NSDictionary.class] ||
          ![json[@"password"] isKindOfClass:NSString.class]) return 2;
      NSData *profile = [NSJSONSerialization dataWithJSONObject:json[@"profile"] options:0 error:NULL];
      NSDictionary *fields = @{(__bridge id)kSecAttrGeneric:profile,
        (__bridge id)kSecAttrLabel:@"ReSchuhe Studio · SMTP",(__bridge id)kSecValueData:[json[@"password"] dataUsingEncoding:NSUTF8StringEncoding]};
      OSStatus status = SecItemUpdate((__bridge CFDictionaryRef)query,(__bridge CFDictionaryRef)fields);
      if (status == errSecItemNotFound) {
        [query addEntriesFromDictionary:fields];
        status = SecItemAdd((__bridge CFDictionaryRef)query,NULL);
      }
      return status == errSecSuccess ? 0 : 1;
    }
    BOOL secret = [operation isEqual:@"read"];
    if (!secret && ![operation isEqual:@"profile"]) return 2;
    query[(__bridge id)kSecReturnAttributes] = @YES;
    if (secret) query[(__bridge id)kSecReturnData] = @YES;
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query,&result);
    if (status == errSecItemNotFound) { fputs("null",stdout); return 0; }
    if (status != errSecSuccess || !result) return 1;
    NSDictionary *attributes = CFBridgingRelease(result);
    NSData *publicData = attributes[(__bridge id)kSecAttrGeneric];
    if (![publicData isKindOfClass:NSData.class]) return 1;
    NSDictionary *profile = [NSJSONSerialization JSONObjectWithData:publicData options:0 error:NULL];
    if (![profile isKindOfClass:NSDictionary.class]) return 1;
    NSMutableDictionary *output = [@{@"profile":profile} mutableCopy];
    if (secret) {
      NSString *password = [[NSString alloc] initWithData:attributes[(__bridge id)kSecValueData] encoding:NSUTF8StringEncoding];
      if (!password) return 1;
      output[@"password"] = password;
    }
    NSData *encoded = [NSJSONSerialization dataWithJSONObject:output options:0 error:NULL];
    [[NSFileHandle fileHandleWithStandardOutput] writeData:encoded];
    return 0;
  }
}
