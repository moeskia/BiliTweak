#include <windows.h>
#include <shellapi.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cwchar>

typedef DWORD (WINAPI *PFN_SIZEW)(LPCWSTR, LPDWORD);
typedef BOOL  (WINAPI *PFN_INFOW)(LPCWSTR, DWORD, DWORD, LPVOID);
typedef BOOL  (WINAPI *PFN_QUERYW)(LPCVOID, LPCWSTR, LPVOID *, PUINT);

static const char *kExports[] = {
    "GetFileVersionInfoA", "GetFileVersionInfoW", "GetFileVersionInfoByHandle",
    "GetFileVersionInfoExA", "GetFileVersionInfoExW",
    "GetFileVersionInfoSizeA", "GetFileVersionInfoSizeW",
    "GetFileVersionInfoSizeExA", "GetFileVersionInfoSizeExW",
    "VerFindFileA", "VerFindFileW", "VerInstallFileA", "VerInstallFileW",
    "VerLanguageNameA", "VerLanguageNameW", "VerQueryValueA", "VerQueryValueW"
};

static bool Exists(const wchar_t *path) {
    return GetFileAttributesW(path) != INVALID_FILE_ATTRIBUTES;
}

static void ResolveDefaultDllPath(wchar_t *outputPath, size_t outputCount) {
    wchar_t exePath[MAX_PATH];
    DWORD exeLength = GetModuleFileNameW(nullptr, exePath, MAX_PATH);
    if (exeLength == 0 || exeLength >= MAX_PATH) {
        wcsncpy(outputPath, L"..\\dist\\version.dll", outputCount - 1);
        outputPath[outputCount - 1] = L'\0';
        return;
    }
    wchar_t *lastBackslash = wcsrchr(exePath, L'\\');
    if (lastBackslash) *lastBackslash = L'\0';

    const wchar_t *relativeCandidates[] = { L"..\\dist\\version.dll", L"dist\\version.dll" };
    for (int candidateIndex = 0; candidateIndex < 2; ++candidateIndex) {
        wchar_t combinedPath[MAX_PATH];
        swprintf(combinedPath, MAX_PATH, L"%ls\\%ls", exePath, relativeCandidates[candidateIndex]);
        wchar_t normalizedPath[MAX_PATH];
        DWORD fullLength = GetFullPathNameW(combinedPath, MAX_PATH, normalizedPath, nullptr);
        if (fullLength > 0 && fullLength < MAX_PATH && Exists(normalizedPath)) {
            wcsncpy(outputPath, normalizedPath, outputCount - 1);
            outputPath[outputCount - 1] = L'\0';
            return;
        }
    }

    wchar_t fallbackPath[MAX_PATH];
    swprintf(fallbackPath, MAX_PATH, L"%ls\\..\\dist\\version.dll", exePath);
    wchar_t normalizedPath[MAX_PATH];
    DWORD fullLength = GetFullPathNameW(fallbackPath, MAX_PATH, normalizedPath, nullptr);
    if (fullLength > 0 && fullLength < MAX_PATH) {
        wcsncpy(outputPath, normalizedPath, outputCount - 1);
    } else {
        wcsncpy(outputPath, L"..\\dist\\version.dll", outputCount - 1);
    }
    outputPath[outputCount - 1] = L'\0';
}

int main() {
    int argumentCount = 0;
    LPWSTR *argumentVector = CommandLineToArgvW(GetCommandLineW(), &argumentCount);

    wchar_t defaultDllPath[MAX_PATH];
    ResolveDefaultDllPath(defaultDllPath, MAX_PATH);
    const wchar_t *dllPath = (argumentVector && argumentCount > 1) ? argumentVector[1] : defaultDllPath;
    const wchar_t *targetPath = (argumentVector && argumentCount > 2) ? argumentVector[2] : L"C:\\Windows\\System32\\version.dll";

    wchar_t tempBasePath[MAX_PATH];
    GetTempPathW(MAX_PATH, tempBasePath);
    wchar_t sandboxPath[MAX_PATH];
    swprintf(sandboxPath, MAX_PATH, L"%lsbt_verapi_%lu", tempBasePath, GetCurrentProcessId());
    CreateDirectoryW(sandboxPath, nullptr);
    SetEnvironmentVariableW(L"LOCALAPPDATA", sandboxPath);

    if (!Exists(dllPath)) {
        wprintf(L"FAIL: dll not found: %ls\n", dllPath);
        LocalFree(argumentVector);
        return 2;
    }

    HMODULE moduleHandle = LoadLibraryExW(dllPath, nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
    if (!moduleHandle) {
        wprintf(L"FAIL: LoadLibraryExW failed (err %lu): %ls\n", GetLastError(), dllPath);
        LocalFree(argumentVector);
        return 3;
    }

    int missingExports = 0;
    for (size_t exportIndex = 0; exportIndex < sizeof(kExports) / sizeof(kExports[0]); ++exportIndex) {
        if (!GetProcAddress(moduleHandle, kExports[exportIndex])) {
            printf("FAIL: missing export: %s\n", kExports[exportIndex]);
            missingExports++;
        }
    }
    if (missingExports) {
        printf("FAILED: %d export(s) missing\n", missingExports);
        LocalFree(argumentVector);
        return 4;
    }

    PFN_SIZEW getSizeProc = (PFN_SIZEW)GetProcAddress(moduleHandle, "GetFileVersionInfoSizeW");
    PFN_INFOW getInfoProc = (PFN_INFOW)GetProcAddress(moduleHandle, "GetFileVersionInfoW");
    PFN_QUERYW queryValueProc = (PFN_QUERYW)GetProcAddress(moduleHandle, "VerQueryValueW");
    if (!getSizeProc || !getInfoProc || !queryValueProc) {
        printf("FAIL: core export lookup returned null\n");
        LocalFree(argumentVector);
        return 4;
    }

    if (!Exists(targetPath)) {
        wprintf(L"FAIL: target not found: %ls\n", targetPath);
        LocalFree(argumentVector);
        return 5;
    }

    DWORD versionHandle = 0;
    DWORD versionInfoSize = getSizeProc(targetPath, &versionHandle);
    if (versionInfoSize == 0) {
        wprintf(L"FAIL: GetFileVersionInfoSizeW returned 0 for %ls (err %lu)\n", targetPath, GetLastError());
        LocalFree(argumentVector);
        return 5;
    }

    void *versionInfoBuffer = malloc(versionInfoSize);
    if (!versionInfoBuffer) {
        printf("FAIL: malloc(%lu) failed\n", versionInfoSize);
        LocalFree(argumentVector);
        return 6;
    }
    if (!getInfoProc(targetPath, 0, versionInfoSize, versionInfoBuffer)) {
        wprintf(L"FAIL: GetFileVersionInfoW failed (err %lu)\n", GetLastError());
        free(versionInfoBuffer);
        LocalFree(argumentVector);
        return 6;
    }

    void *rootValuePointer = nullptr;
    UINT rootValueLength = 0;
    if (!queryValueProc(versionInfoBuffer, L"\\", &rootValuePointer, &rootValueLength)) {
        printf("FAIL: root VerQueryValueW failed\n");
        free(versionInfoBuffer);
        LocalFree(argumentVector);
        return 7;
    }

    wchar_t descriptionKey[256];
    void *translationPointer = nullptr;
    UINT translationLength = 0;
    if (queryValueProc(versionInfoBuffer, L"\\VarFileInfo\\Translation", &translationPointer, &translationLength) && translationLength >= 4) {
        WORD *translationWords = (WORD *)translationPointer;
        swprintf(descriptionKey, 256, L"\\StringFileInfo\\%04x%04x\\FileDescription", translationWords[0], translationWords[1]);
        void *descriptionPointer = nullptr;
        UINT descriptionLength = 0;
        if (queryValueProc(versionInfoBuffer, descriptionKey, &descriptionPointer, &descriptionLength) && descriptionPointer) {
            wprintf(L"ok: FileDescription(%ls) = %ls\n", targetPath, (const wchar_t *)descriptionPointer);
        } else {
            printf("ok: root query succeeded (no FileDescription)\n");
        }
    } else {
        printf("ok: root query succeeded (no translation table)\n");
    }

    free(versionInfoBuffer);
    printf("PASS: all %d exports present and version APIs functional via proxy\n",
           (int)(sizeof(kExports) / sizeof(kExports[0])));

    wchar_t dataDirectory[MAX_PATH];
    swprintf(dataDirectory, MAX_PATH, L"%ls\\BiliTweak", sandboxPath);
    RemoveDirectoryW(dataDirectory);
    RemoveDirectoryW(sandboxPath);

    LocalFree(argumentVector);
    return 0;
}
