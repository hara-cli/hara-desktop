// Desk-owned native verifier. No renderer input, no process-ID fallback.
// This slice implements the explicit local B mode only.
#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <bsm/libbsm.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static bool local_signing_info(SecStaticCodeRef code, bool helper, char hash[41]) {
    CFDictionaryRef info = NULL;
    bool ok = false;
    if (SecCodeCopySigningInformation(code, kSecCSSigningInformation, &info) != errSecSuccess || !info) goto done;
    CFTypeRef flags = CFDictionaryGetValue(info, kSecCodeInfoFlags);
    CFTypeRef team = CFDictionaryGetValue(info, kSecCodeInfoTeamIdentifier);
    CFTypeRef entitlements = CFDictionaryGetValue(info, kSecCodeInfoEntitlementsDict);
    CFTypeRef raw_entitlements = CFDictionaryGetValue(info, kSecCodeInfoEntitlements);
    CFTypeRef unique = CFDictionaryGetValue(info, kSecCodeInfoUnique);
    int32_t bits = 0;
    if (!flags || CFGetTypeID(flags) != CFNumberGetTypeID()
        || !CFNumberGetValue((CFNumberRef)flags, kCFNumberSInt32Type, &bits)
        || !(bits & kSecCodeSignatureAdhoc) || team) goto done;
    if (helper) {
        if (!(bits & kSecCodeSignatureRuntime)
            || (entitlements && (CFGetTypeID(entitlements) != CFDictionaryGetTypeID()
                || CFDictionaryGetCount((CFDictionaryRef)entitlements) != 0))
            || (!entitlements && raw_entitlements)) goto done;
        if (!unique || CFGetTypeID(unique) != CFDataGetTypeID() || CFDataGetLength((CFDataRef)unique) != 20) goto done;
        if (hash) {
            const UInt8 *bytes = CFDataGetBytePtr((CFDataRef)unique);
            for (int i = 0; i < 20; i++) snprintf(hash + i * 2, 3, "%02x", bytes[i]);
        }
    }
    ok = true;
done:
    if (info) CFRelease(info);
    return ok;
}
static SecRequirementRef cdhash_requirement(const char *hash) {
    if (!hash || strlen(hash) != 40 || strspn(hash, "0123456789abcdef") != 40) return NULL;
    char expression[64];
    if (snprintf(expression, sizeof(expression), "cdhash H\"%s\"", hash) != 50) return NULL;
    CFStringRef text = CFStringCreateWithCString(NULL, expression, kCFStringEncodingASCII);
    SecRequirementRef req = NULL;
    if (!text) return NULL;
    OSStatus status = SecRequirementCreateWithString(text, kSecCSDefaultFlags, &req);
    CFRelease(text);
    if (status != errSecSuccess) { if (req) CFRelease(req); return NULL; }
    return req;
}
static bool static_hash(const char *path, SecRequirementRef req, char hash[41]) {
    CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8 *)path, strlen(path), false);
    SecStaticCodeRef code = NULL;
    bool ok = url && SecStaticCodeCreateWithPath(url, kSecCSDefaultFlags, &code) == errSecSuccess && code
        && SecStaticCodeCheckValidityWithErrors(code, kSecCSStrictValidate | kSecCSCheckAllArchitectures, req, NULL) == errSecSuccess
        && local_signing_info(code, true, hash);
    if (code) CFRelease(code);
    if (url) CFRelease(url);
    return ok;
}
int workspace_preview_local_parent(void) {
    SecCodeRef code = NULL;
    bool ok = SecCodeCopySelf(kSecCSDefaultFlags, &code) == errSecSuccess && code
        && SecCodeCheckValidity(code, kSecCSDefaultFlags, NULL) == errSecSuccess
        && local_signing_info(code, false, NULL);
    if (code) CFRelease(code);
    return ok;
}
int workspace_preview_local_path(const char *path, const char *expected) {
    SecRequirementRef req = cdhash_requirement(expected);
    char hash[41];
    bool ok = req && static_hash(path, req, hash) && strcmp(hash, expected) == 0;
    if (req) CFRelease(req);
    return ok;
}
int workspace_preview_local_peer(int fd, int pid, const char *expected) {
    audit_token_t token;
    socklen_t size = sizeof(token);
    if (pid <= 1 || getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &size) != 0 || size != sizeof(token)
        || audit_token_to_pid(token) != pid || audit_token_to_euid(token) != geteuid()) return 0;
    SecRequirementRef req = cdhash_requirement(expected);
    CFDataRef audit = CFDataCreate(NULL, (const UInt8 *)&token, sizeof(token));
    const void *keys[] = {kSecGuestAttributeAudit};
    const void *values[] = {audit};
    CFDictionaryRef attrs = audit ? CFDictionaryCreate(NULL, keys, values, 1,
        &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks) : NULL;
    SecCodeRef guest = NULL;
    char hash[41];
    bool ok = req && attrs && SecCodeCopyGuestWithAttributes(NULL, attrs, kSecCSDefaultFlags, &guest) == errSecSuccess
        && guest && SecCodeCheckValidity(guest, kSecCSDefaultFlags, req) == errSecSuccess
        && local_signing_info(guest, true, hash) && strcmp(hash, expected) == 0;
    if (guest) CFRelease(guest);
    if (attrs) CFRelease(attrs);
    if (audit) CFRelease(audit);
    if (req) CFRelease(req);
    return ok;
}
#ifdef HARA_PREVIEW_BUILD_PIN_TOOL
// Host-architecture build tool; reads only newly constructed target binary.
int main(int argc, char **argv) {
    char hash[41];
    if (argc != 2 || !static_hash(argv[1], NULL, hash)) return 1;
    puts(hash);
    return 0;
}
#endif
