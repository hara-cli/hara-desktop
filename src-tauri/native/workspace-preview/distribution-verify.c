// Read-only signing-run verifier, never a shipped binary. No keychain writes.
#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
static bool identifier_ok(const char *id) {
    const char *a="com.nanhara.hara.preview.supervisor.", *b="com.nanhara.hara.preview.worker.";
    size_t prefix=!strncmp(id,a,strlen(a))?strlen(a):!strncmp(id,b,strlen(b))?strlen(b):0;
    return prefix && strlen(id+prefix)==32 && strspn(id+prefix,"0123456789abcdef")==32;
}
int main(int argc,char **argv) {
    if(argc!=3||!identifier_ok(argv[2]))return 1;
    char expression[768];
    int n=snprintf(expression,sizeof(expression),
      "anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists "
      "and certificate leaf[field.1.2.840.113635.100.6.1.13] exists "
      "and certificate leaf[subject.OU] = \"4GMBSXJ67T\" and identifier \"%s\"",argv[2]);
    if(n<0||(size_t)n>=sizeof(expression))return 1;
    CFStringRef text=CFStringCreateWithCString(NULL,expression,kCFStringEncodingASCII);
    CFURLRef url=CFURLCreateFromFileSystemRepresentation(NULL,(const UInt8*)argv[1],strlen(argv[1]),false);
    SecRequirementRef requirement=NULL; SecStaticCodeRef code=NULL; CFDictionaryRef info=NULL; bool ok=false;
    if(!text||!url||SecRequirementCreateWithString(text,kSecCSDefaultFlags,&requirement)!=errSecSuccess
       ||!requirement||SecStaticCodeCreateWithPath(url,kSecCSDefaultFlags,&code)!=errSecSuccess||!code
       ||SecStaticCodeCheckValidityWithErrors(code,kSecCSStrictValidate|kSecCSCheckAllArchitectures,requirement,NULL)!=errSecSuccess
       ||SecCodeCopySigningInformation(code,kSecCSSigningInformation,&info)!=errSecSuccess||!info)goto done;
    CFTypeRef flags=CFDictionaryGetValue(info,kSecCodeInfoFlags),timestamp=CFDictionaryGetValue(info,kSecCodeInfoTimestamp),
      dict=CFDictionaryGetValue(info,kSecCodeInfoEntitlementsDict),raw=CFDictionaryGetValue(info,kSecCodeInfoEntitlements),
      hash=CFDictionaryGetValue(info,kSecCodeInfoUnique);
    int32_t bits=0;
    if(!flags||CFGetTypeID(flags)!=CFNumberGetTypeID()||!CFNumberGetValue((CFNumberRef)flags,kCFNumberSInt32Type,&bits)
       ||(bits&kSecCodeSignatureAdhoc)||!(bits&kSecCodeSignatureRuntime)
       ||!timestamp||CFGetTypeID(timestamp)!=CFDateGetTypeID()
       ||(dict&&(CFGetTypeID(dict)!=CFDictionaryGetTypeID()||CFDictionaryGetCount((CFDictionaryRef)dict)!=0))
       ||(!dict&&raw)||!hash||CFGetTypeID(hash)!=CFDataGetTypeID()||CFDataGetLength((CFDataRef)hash)!=20)goto done;
    const UInt8 *bytes=CFDataGetBytePtr((CFDataRef)hash);
    for(int i=0;i<20;i++)printf("%02x",bytes[i]);puts("");ok=true;
done:
    if(info)CFRelease(info);if(code)CFRelease(code);if(requirement)CFRelease(requirement);if(url)CFRelease(url);if(text)CFRelease(text);
    return ok?0:1;
}
