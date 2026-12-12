#include <windows.h>
#include <cstdio>
#include <cstring>

#include "../src/dll/version_proxy.cpp"

static int failureCount = 0;

static void check(bool condition, const char *label) {
    if (condition) {
        printf("ok: %s\n", label);
    } else {
        printf("FAIL: %s\n", label);
        failureCount++;
    }
}

static bool writeBytes(const wchar_t *path, const unsigned char *data, DWORD length) {
    HANDLE fileHandle = CreateFileW(path, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (fileHandle == INVALID_HANDLE_VALUE) return false;
    DWORD bytesWritten = 0;
    BOOL okFlag = WriteFile(fileHandle, data, length, &bytesWritten, nullptr);
    CloseHandle(fileHandle);
    return okFlag && bytesWritten == length;
}

static bool computeStampFrom(const wchar_t *filePath, unsigned char outStamp[16]) {
    WIN32_FILE_ATTRIBUTE_DATA fileAttributes;
    if (!GetFileAttributesExW(filePath, GetFileExInfoStandard, &fileAttributes)) return false;
    unsigned long long fileSize = ((unsigned long long)fileAttributes.nFileSizeHigh << 32) | fileAttributes.nFileSizeLow;
    unsigned long long fileTime = ((unsigned long long)fileAttributes.ftLastWriteTime.dwHighDateTime << 32) |
                                  fileAttributes.ftLastWriteTime.dwLowDateTime;
    memcpy(outStamp, &fileSize, 8);
    memcpy(outStamp + 8, &fileTime, 8);
    return true;
}

static bool detourReadEquals(const wchar_t *openedPath, const char *expected) {
    HANDLE fileHandle = DetourCreateFileW(openedPath, GENERIC_READ, FILE_SHARE_READ, nullptr,
                                          OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (fileHandle == INVALID_HANDLE_VALUE) return false;
    char buffer[256];
    DWORD bytesRead = 0;
    BOOL okFlag = ReadFile(fileHandle, buffer, sizeof(buffer), &bytesRead, nullptr);
    CloseHandle(fileHandle);
    if (!okFlag) return false;
    size_t expectedLength = strlen(expected);
    return bytesRead == expectedLength && memcmp(buffer, expected, expectedLength) == 0;
}

int main() {
    wchar_t tempBasePath[MAX_PATH];
    GetTempPathW(MAX_PATH, tempBasePath);
    wchar_t tempRoot[MAX_PATH];
    swprintf(tempRoot, MAX_PATH, L"%lsbt_redirect_%lu_%llu", tempBasePath, GetCurrentProcessId(),
             (unsigned long long)GetTickCount64());
    CreateDirectoryW(tempRoot, nullptr);

    swprintf(g_appAsar, MAX_PATH * 2, L"%ls\\app.asar", tempRoot);
    swprintf(g_patchAsar, MAX_PATH * 2, L"%ls\\app.patch.asar", tempRoot);
    swprintf(g_stampPath, MAX_PATH * 2, L"%ls\\stamp.bin", tempRoot);
    swprintf(g_dataDir, MAX_PATH * 2, L"%ls", tempRoot);
    g_logPath[0] = 0;
    g_trueCreateFileW = (PFN_CreateFileW)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "CreateFileW");
    g_trueCreateFile2 = (PFN_CreateFile2)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "CreateFile2");
    g_redirect = 0;
    g_loggedState = 0;

    const char *originalContent = "ORIGINAL-ASAR-CONTENT-0123456789";
    const char *patchedContent = "PATCHED-ASAR-CONTENT-ABCDEFGHIJKLMN";
    check(writeBytes(g_appAsar, (const unsigned char *)originalContent, (DWORD)strlen(originalContent)), "write original app.asar");
    check(writeBytes(g_patchAsar, (const unsigned char *)patchedContent, (DWORD)strlen(patchedContent)), "write patched app.patch.asar");

    unsigned char goodStamp[16];
    check(computeStampFrom(g_appAsar, goodStamp), "compute matching stamp from app.asar");
    check(writeBytes(g_stampPath, goodStamp, 16), "write matching stamp.bin");

    RefreshRedirectState();
    check(g_redirect == 1, "armed with matching stamp");
    check(detourReadEquals(g_appAsar, patchedContent), "detour serves patched data when armed");
    check(!detourReadEquals(g_appAsar, originalContent), "detour does not serve original when armed");

    HANDLE stampHandle = CreateFileW(g_stampPath, GENERIC_WRITE | DELETE,
                                      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                                      OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    check(stampHandle != INVALID_HANDLE_VALUE, "open stamp for concurrent write/delete access");
    g_redirect = 0;
    RefreshRedirectState();
    check(g_redirect == 1, "stamp reader shares concurrent write/delete access");
    if (stampHandle != INVALID_HANDLE_VALUE) CloseHandle(stampHandle);

    stampHandle = CreateFileW(g_stampPath, GENERIC_READ, 0, nullptr,
                              OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    check(stampHandle != INVALID_HANDLE_VALUE, "lock stamp exclusively");
    RefreshRedirectState();
    check(g_redirect == 1, "stays armed while stamp is locked");
    if (stampHandle != INVALID_HANDLE_VALUE) CloseHandle(stampHandle);

    unsigned char mismatchedStamp[16];
    memcpy(mismatchedStamp, goodStamp, 16);
    mismatchedStamp[8] = (unsigned char)(mismatchedStamp[8] ^ 0xFF);
    check(writeBytes(g_stampPath, mismatchedStamp, 16), "write mismatching stamp.bin");
    RefreshRedirectState();
    check(g_redirect == 0, "disarmed on stamp mismatch");
    check(detourReadEquals(g_appAsar, originalContent), "detour falls back to original when disarmed");

    check(writeBytes(g_stampPath, goodStamp, 16), "restore matching stamp.bin");
    RefreshRedirectState();
    check(g_redirect == 1, "re-armed after match restored");

    unsigned char shortStamp[8] = {0};
    check(writeBytes(g_stampPath, shortStamp, 8), "write short stamp.bin");
    RefreshRedirectState();
    check(g_redirect == 1, "stays armed on short/unreadable stamp");
    check(detourReadEquals(g_appAsar, patchedContent), "detour keeps serving patch with unreadable stamp");
    g_redirect = 0;
    RefreshRedirectState();
    check(g_redirect == 0, "unreadable stamp does not arm redirect");

    check(writeBytes(g_stampPath, goodStamp, 16), "restore matching stamp.bin again");
    RefreshRedirectState();
    check(g_redirect == 1, "re-armed before unreadable-stamp case");
    check(DeleteFileW(g_stampPath) != 0, "remove stamp.bin temporarily");
    RefreshRedirectState();
    check(g_redirect == 1, "stays armed when stamp missing");
    g_redirect = 0;
    RefreshRedirectState();
    check(g_redirect == 0, "missing stamp does not arm redirect");
    g_redirect = 1;
    check(CreateDirectoryW(g_stampPath, nullptr) != 0, "replace stamp.bin with a directory");
    RefreshRedirectState();
    check(g_redirect == 1, "stays armed when stamp cannot be opened");
    check(detourReadEquals(g_appAsar, patchedContent), "detour keeps serving patch when stamp open fails");
    RemoveDirectoryW(g_stampPath);

    check(writeBytes(g_stampPath, goodStamp, 16), "restore stamp before patch-missing case");
    RefreshRedirectState();
    check(g_redirect == 1, "re-armed before patch-missing case");
    DeleteFileW(g_patchAsar);
    RefreshRedirectState();
    check(g_redirect == 1, "stays armed when patch missing");
    check(detourReadEquals(g_appAsar, originalContent), "detour falls back to original when patch missing");
    g_redirect = 0;
    RefreshRedirectState();
    check(g_redirect == 0, "missing patch does not arm redirect");

    check(writeBytes(g_patchAsar, (const unsigned char *)patchedContent, (DWORD)strlen(patchedContent)), "restore patched asar");
    RefreshRedirectState();
    check(g_redirect == 1, "re-armed before app.asar-missing case");
    DeleteFileW(g_appAsar);
    RefreshRedirectState();
    check(g_redirect == 0, "disarmed when original app.asar missing after armed");

    wchar_t queryPath[MAX_PATH * 2];
    swprintf(queryPath, MAX_PATH * 2, L"%ls", g_appAsar);
    check(IsAppAsarPath(queryPath), "exact app.asar path matches");
    swprintf(queryPath, MAX_PATH * 2, L"\\\\?\\%ls", g_appAsar);
    check(IsAppAsarPath(queryPath), "\\\\?\\ prefixed app.asar matches");
    swprintf(queryPath, MAX_PATH * 2, L"\\??\\%ls", g_appAsar);
    check(IsAppAsarPath(queryPath), "\\??\\ prefixed app.asar matches");
    check(!IsAppAsarPath(L"C:\\other\\resources\\app.asar"), "foreign resources\\app.asar ignored");
    check(!IsAppAsarPath(g_patchAsar), "app.patch.asar not treated as target");

    DeleteFileW(g_appAsar);
    DeleteFileW(g_patchAsar);
    DeleteFileW(g_stampPath);
    RemoveDirectoryW(tempRoot);

    if (failureCount == 0) {
        printf("PASS redirect_test\n");
        return 0;
    }
    printf("FAILED redirect_test: %d failure(s)\n", failureCount);
    return 1;
}
