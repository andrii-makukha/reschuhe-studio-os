#import <Foundation/Foundation.h>
#import <Security/Security.h>

// The password is passed only over the private pipes to this process. A metadata
// lookup reads the generic attributes of the item, without requesting its secret.
int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc != 3 && argc != 4) return 2;
    NSString *operation = [NSString stringWithUTF8String:argv[1]];
    NSString *account = [NSString stringWithUTF8String:argv[2]];
    if (![[NSUUID alloc] initWithUUIDString:account]) return 2;
    NSString *slot = argc == 4 ? [NSString stringWithUTF8String:argv[3]] : @"legacy";
    BOOL legacy = [slot isEqual:@"legacy"];
    if (!legacy && ![slot isEqual:@"B2B"] && ![slot isEqual:@"B2C"]) return 2;
    NSString *originalService = @"de.reschuhe.studio.document-mail";
    NSString *service = legacy ? originalService : [originalService stringByAppendingFormat:@".%@", slot];
    NSString *label = legacy ? @"ReSchuhe Studio · SMTP" : [@"ReSchuhe Studio · SMTP · " stringByAppendingString:slot];
    NSMutableDictionary *query = [@{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService:service,
      (__bridge id)kSecAttrAccount:account} mutableCopy];
    if ([operation isEqual:@"assign"] && !legacy) {
      query[(__bridge id)kSecAttrService] = originalService;
      NSDictionary *changes = @{(__bridge id)kSecAttrService:service, (__bridge id)kSecAttrLabel:label};
      // Move the existing item in place. Its password and access controls stay in Keychain.
      return SecItemUpdate((__bridge CFDictionaryRef)query,(__bridge CFDictionaryRef)changes) == errSecSuccess ? 0 : 1;
    }
    if ([operation isEqual:@"save"]) {
      NSData *input = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
      NSDictionary *json = [NSJSONSerialization JSONObjectWithData:input options:0 error:NULL];
      if (![json isKindOfClass:NSDictionary.class] || ![json[@"profile"] isKindOfClass:NSDictionary.class] ||
          ![json[@"password"] isKindOfClass:NSString.class]) return 2;
      NSData *profile = [NSJSONSerialization dataWithJSONObject:json[@"profile"] options:0 error:NULL];
      NSDictionary *fields = @{(__bridge id)kSecAttrGeneric:profile,
        (__bridge id)kSecAttrLabel:label,(__bridge id)kSecValueData:[json[@"password"] dataUsingEncoding:NSUTF8StringEncoding]};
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
