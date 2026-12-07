// version.dll proxy for 哔哩哔哩 PC client (Electron 21 / Chromium 106).
//
// Purpose: make the application load a locally rebuilt app.asar (with the
// BiliAdBlock main-process hook) without modifying anything inside Program Files.
//
// Build (x64, MinGW):
//   g++ -O2 -shared -static-libgcc -static-libstdc++ -o version.dll version_proxy.cpp version.def
//
// Mechanics:
//   * all 17 version.dll exports are forwarded to %SystemRoot%\System32\version.dll
//   * CreateFileW / CreateFile2 in the main module (and app-local DLLs) are IAT-hooked
//   * %LOCALAPPDATA%\BiliAdBlock\stamp.bin holds {uint64 size, uint64 FILETIME} of the
//     installed resources\app.asar. When it matches, opens of app.asar are redirected to
//     %LOCALAPPDATA%\BiliAdBlock\app.patch.asar.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <tlhelp32.h>
#include <cstdio>
#include <cwchar>
#include <cstring>

// ---------------------------------------------------------------- version.dll exports

typedef BOOL  (WINAPI *PFN_GetFileVersionInfoA)(LPCSTR, DWORD, DWORD, LPVOID);
typedef BOOL  (WINAPI *PFN_GetFileVersionInfoW)(LPCWSTR, DWORD, DWORD, LPVOID);
typedef BOOL  (WINAPI *PFN_GetFileVersionInfoByHandle)(DWORD, HANDLE, LPVOID);
typedef BOOL  (WINAPI *PFN_GetFileVersionInfoExA)(DWORD, LPCSTR, DWORD, DWORD, LPVOID);
typedef BOOL  (WINAPI *PFN_GetFileVersionInfoExW)(DWORD, LPCWSTR, DWORD, DWORD, LPVOID);
typedef DWORD (WINAPI *PFN_GetFileVersionInfoSizeA)(LPCSTR, LPDWORD);
typedef DWORD (WINAPI *PFN_GetFileVersionInfoSizeW)(LPCWSTR, LPDWORD);
typedef DWORD (WINAPI *PFN_GetFileVersionInfoSizeExA)(DWORD, LPCSTR, LPDWORD);
typedef DWORD (WINAPI *PFN_GetFileVersionInfoSizeExW)(DWORD, LPCWSTR, LPDWORD);
typedef DWORD (WINAPI *PFN_VerFindFileA)(DWORD, LPSTR, LPSTR, LPSTR, LPSTR, PUINT, LPSTR, PUINT);
typedef DWORD (WINAPI *PFN_VerFindFileW)(DWORD, LPWSTR, LPWSTR, LPWSTR, LPWSTR, PUINT, LPWSTR, PUINT);
typedef DWORD (WINAPI *PFN_VerInstallFileA)(DWORD, LPSTR, LPSTR, LPSTR, LPSTR, LPSTR, LPSTR, PUINT);
typedef DWORD (WINAPI *PFN_VerInstallFileW)(DWORD, LPWSTR, LPWSTR, LPWSTR, LPWSTR, LPWSTR, LPWSTR, PUINT);
typedef DWORD (WINAPI *PFN_VerLanguageNameA)(DWORD, LPSTR, DWORD);
typedef DWORD (WINAPI *PFN_VerLanguageNameW)(DWORD, LPWSTR, DWORD);
typedef BOOL  (WINAPI *PFN_VerQueryValueA)(LPCVOID, LPCSTR, LPVOID *, PUINT);
typedef BOOL  (WINAPI *PFN_VerQueryValueW)(LPCVOID, LPCWSTR, LPVOID *, PUINT);

// marker used by install.ps1 / uninstall.ps1 to recognise this DLL
extern "C" __attribute__((used)) const char kBiliAdBlockMarker[] =
    "BiliAdBlock/version.dll:do-not-restore";

static HMODULE g_sysVersion;
static INIT_ONCE g_sysOnce = INIT_ONCE_STATIC_INIT;

static BOOL CALLBACK LoadSystemVersion(PINIT_ONCE, PVOID, PVOID *) {
    wchar_t path[MAX_PATH];
    UINT n = GetSystemDirectoryW(path, MAX_PATH);
    if (n == 0 || n + 16 >= MAX_PATH) return TRUE;
    lstrcatW(path, L"\\version.dll");
    g_sysVersion = LoadLibraryExW(path, nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
    return TRUE;
}

static FARPROC SysProc(const char *name) {
    InitOnceExecuteOnce(&g_sysOnce, LoadSystemVersion, nullptr, nullptr);
    return g_sysVersion ? GetProcAddress(g_sysVersion, name) : nullptr;
}

// Internal names are aliased to the public names in version.def so they can't
// collide with the winver.h declarations.
#define BILI_FORWARD(ret, internal, realname, params, args)                  \
    extern "C" ret WINAPI internal params {            \
        typedef ret (WINAPI *Fn) params;                                     \
        Fn fn = (Fn)SysProc(realname);                                       \
        return fn ? fn args : (ret)0;                                        \
    }

BILI_FORWARD(BOOL,  bili_GetFileVersionInfoA,        "GetFileVersionInfoA",        (LPCSTR a, DWORD b, DWORD c, LPVOID d), (a, b, c, d))
BILI_FORWARD(BOOL,  bili_GetFileVersionInfoW,        "GetFileVersionInfoW",        (LPCWSTR a, DWORD b, DWORD c, LPVOID d), (a, b, c, d))
BILI_FORWARD(BOOL,  bili_GetFileVersionInfoByHandle, "GetFileVersionInfoByHandle", (DWORD a, HANDLE b, LPVOID c), (a, b, c))
BILI_FORWARD(BOOL,  bili_GetFileVersionInfoExA,      "GetFileVersionInfoExA",      (DWORD a, LPCSTR b, DWORD c, DWORD d, LPVOID e), (a, b, c, d, e))
BILI_FORWARD(BOOL,  bili_GetFileVersionInfoExW,      "GetFileVersionInfoExW",      (DWORD a, LPCWSTR b, DWORD c, DWORD d, LPVOID e), (a, b, c, d, e))
BILI_FORWARD(DWORD, bili_GetFileVersionInfoSizeA,    "GetFileVersionInfoSizeA",    (LPCSTR a, LPDWORD b), (a, b))
BILI_FORWARD(DWORD, bili_GetFileVersionInfoSizeW,    "GetFileVersionInfoSizeW",    (LPCWSTR a, LPDWORD b), (a, b))
BILI_FORWARD(DWORD, bili_GetFileVersionInfoSizeExA,  "GetFileVersionInfoSizeExA",  (DWORD a, LPCSTR b, LPDWORD c), (a, b, c))
BILI_FORWARD(DWORD, bili_GetFileVersionInfoSizeExW,  "GetFileVersionInfoSizeExW",  (DWORD a, LPCWSTR b, LPDWORD c), (a, b, c))
BILI_FORWARD(DWORD, bili_VerFindFileA,               "VerFindFileA",               (DWORD a, LPSTR b, LPSTR c, LPSTR d, LPSTR e, PUINT f, LPSTR g, PUINT h), (a, b, c, d, e, f, g, h))
BILI_FORWARD(DWORD, bili_VerFindFileW,               "VerFindFileW",               (DWORD a, LPWSTR b, LPWSTR c, LPWSTR d, LPWSTR e, PUINT f, LPWSTR g, PUINT h), (a, b, c, d, e, f, g, h))
BILI_FORWARD(DWORD, bili_VerInstallFileA,            "VerInstallFileA",            (DWORD a, LPSTR b, LPSTR c, LPSTR d, LPSTR e, LPSTR f, LPSTR g, PUINT h), (a, b, c, d, e, f, g, h))
BILI_FORWARD(DWORD, bili_VerInstallFileW,            "VerInstallFileW",            (DWORD a, LPWSTR b, LPWSTR c, LPWSTR d, LPWSTR e, LPWSTR f, LPWSTR g, PUINT h), (a, b, c, d, e, f, g, h))
BILI_FORWARD(DWORD, bili_VerLanguageNameA,           "VerLanguageNameA",           (DWORD a, LPSTR b, DWORD c), (a, b, c))
BILI_FORWARD(DWORD, bili_VerLanguageNameW,           "VerLanguageNameW",           (DWORD a, LPWSTR b, DWORD c), (a, b, c))
BILI_FORWARD(BOOL,  bili_VerQueryValueA,             "VerQueryValueA",             (LPCVOID a, LPCSTR b, LPVOID *c, PUINT d), (a, b, c, d))
BILI_FORWARD(BOOL,  bili_VerQueryValueW,             "VerQueryValueW",             (LPCVOID a, LPCWSTR b, LPVOID *c, PUINT d), (a, b, c, d))

// ---------------------------------------------------------------- redirection

typedef HANDLE (WINAPI *PFN_CreateFileW)(LPCWSTR, DWORD, DWORD, LPSECURITY_ATTRIBUTES, DWORD, DWORD, HANDLE);
typedef HANDLE (WINAPI *PFN_CreateFile2)(LPCWSTR, DWORD, DWORD, DWORD, LPVOID);

static PFN_CreateFileW g_trueCreateFileW;
static PFN_CreateFile2 g_trueCreateFile2;
static thread_local int g_busy;

static wchar_t g_dataDir[MAX_PATH * 2];
static wchar_t g_appAsar[MAX_PATH * 2];
static wchar_t g_patchAsar[MAX_PATH * 2];
static wchar_t g_stampPath[MAX_PATH * 2];
static wchar_t g_logPath[MAX_PATH * 2];
static wchar_t g_selfPath[MAX_PATH];
static volatile LONG g_redirect;
static volatile LONG g_loggedState;

BOOL WINAPI DllMain(HMODULE, DWORD, LPVOID);

static bool EqNoCase(const wchar_t *a, const wchar_t *b) {
    return CompareStringOrdinal(a, -1, b, -1, TRUE) == CSTR_EQUAL;
}

static bool PrefixNoCase(const wchar_t *s, const wchar_t *prefix) {
    int n = (int)wcslen(prefix);
    if (n <= 0) return false;
    return CompareStringOrdinal(s, n, prefix, n, TRUE) == CSTR_EQUAL;
}

static void BuildPaths() {
    wchar_t exe[MAX_PATH * 2];
    DWORD n = GetModuleFileNameW(nullptr, exe, MAX_PATH * 2);
    if (n == 0 || n >= MAX_PATH * 2) return;
    wchar_t *slash = wcsrchr(exe, L'\\');
    if (!slash) return;
    *slash = 0;
    swprintf(g_appAsar, MAX_PATH * 2, L"%ls\\resources\\app.asar", exe);

    wchar_t lad[MAX_PATH];
    DWORD ln = GetEnvironmentVariableW(L"LOCALAPPDATA", lad, MAX_PATH);
    if (ln == 0 || ln >= MAX_PATH) {
        DWORD tn = GetEnvironmentVariableW(L"TEMP", lad, MAX_PATH);
        if (tn == 0 || tn >= MAX_PATH) return;
    }
    swprintf(g_dataDir, MAX_PATH * 2, L"%ls\\BiliAdBlock", lad);
    swprintf(g_patchAsar, MAX_PATH * 2, L"%ls\\app.patch.asar", g_dataDir);
    swprintf(g_stampPath, MAX_PATH * 2, L"%ls\\stamp.bin", g_dataDir);
    swprintf(g_logPath, MAX_PATH * 2, L"%ls\\dll.log", g_dataDir);
}

static void Log(const wchar_t *msg) {
    if (!g_logPath[0] || g_busy || !g_trueCreateFileW) return;
    g_busy++;
    CreateDirectoryW(g_dataDir, nullptr);
    HANDLE h = g_trueCreateFileW(g_logPath, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                 nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h != INVALID_HANDLE_VALUE) {
        LARGE_INTEGER sz;
        if (GetFileSizeEx(h, &sz) && sz.QuadPart > 256 * 1024) {
            LARGE_INTEGER zero;
            zero.QuadPart = 0;
            SetFilePointerEx(h, zero, nullptr, FILE_BEGIN);
            SetEndOfFile(h);
        }
        SYSTEMTIME st;
        GetLocalTime(&st);
        wchar_t line[1200];
        int len = swprintf(line, 1200, L"[%04u-%02u-%02u %02u:%02u:%02u] %ls\r\n",
                           st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond, msg);
        if (len > 0) {
            char utf8[2400];
            int n = WideCharToMultiByte(CP_UTF8, 0, line, len, utf8, sizeof(utf8) - 1, nullptr, nullptr);
            if (n > 0) {
                DWORD wrote = 0;
                WriteFile(h, utf8, (DWORD)n, &wrote, nullptr);
            }
        }
        CloseHandle(h);
    }
    g_busy--;
}

static bool IsAppAsarPath(LPCWSTR name) {
    if (!name || !g_appAsar[0]) return false;
    const wchar_t *p = name;
    if (wcsncmp(p, L"\\\\?\\", 4) == 0) p += 4;
    else if (wcsncmp(p, L"\\??\\", 4) == 0) p += 4;
    if (EqNoCase(p, g_appAsar)) return true;
    size_t len = wcslen(p);
    size_t tail = wcslen(L"\\resources\\app.asar");
    if (len >= tail && EqNoCase(p + len - tail, L"\\resources\\app.asar")) {
        wchar_t full[MAX_PATH * 2];
        DWORD fn = GetFullPathNameW(p, MAX_PATH * 2, full, nullptr);
        if (fn > 0 && fn < MAX_PATH * 2 && EqNoCase(full, g_appAsar)) return true;
    }
    return false;
}

static void RefreshRedirectState() {
    if (!g_appAsar[0] || !g_trueCreateFileW) return;
    WIN32_FILE_ATTRIBUTE_DATA fad;
    if (!GetFileAttributesExW(g_appAsar, GetFileExInfoStandard, &fad)) {
        if (InterlockedExchange(&g_loggedState, 1) == 0) Log(L"app.asar not found");
        return;
    }
    unsigned long long size = ((unsigned long long)fad.nFileSizeHigh << 32) | fad.nFileSizeLow;
    unsigned long long ftime = ((unsigned long long)fad.ftLastWriteTime.dwHighDateTime << 32) |
                               fad.ftLastWriteTime.dwLowDateTime;

    HANDLE h = g_trueCreateFileW(g_stampPath, GENERIC_READ, FILE_SHARE_READ, nullptr,
                                 OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) {
        if (InterlockedExchange(&g_loggedState, 1) == 0) Log(L"stamp.bin missing");
        return;
    }
    unsigned char buf[16] = {0};
    DWORD read = 0;
    BOOL ok = ReadFile(h, buf, 16, &read, nullptr);
    CloseHandle(h);
    if (!ok || read != 16) return;

    unsigned long long ssize = 0, sftime = 0;
    memcpy(&ssize, buf, 8);
    memcpy(&sftime, buf + 8, 8);
    if (ssize != size || sftime != ftime) {
        if (InterlockedExchange(&g_loggedState, 1) == 0) {
            wchar_t line[1200];
            swprintf(line, 1200, L"stamp mismatch file=(%llu,%llu) stamp=(%llu,%llu) path=%ls",
                     size, ftime, ssize, sftime, g_appAsar);
            Log(line);
        }
        return;
    }
    if (GetFileAttributesW(g_patchAsar) == INVALID_FILE_ATTRIBUTES) {
        if (InterlockedExchange(&g_loggedState, 1) == 0) Log(L"app.patch.asar missing");
        return;
    }

    if (InterlockedExchange(&g_redirect, 1) == 0) {
        wchar_t line[1200];
        swprintf(line, 1200, L"redirect armed (pid %lu): %ls", GetCurrentProcessId(), g_patchAsar);
        Log(line);
    }
}

static HANDLE WINAPI DetourCreateFileW(LPCWSTR name, DWORD access, DWORD share,
                                       LPSECURITY_ATTRIBUTES sa, DWORD disp, DWORD flags, HANDLE tmpl) {
    if (!g_trueCreateFileW) return INVALID_HANDLE_VALUE;
    if (g_redirect && g_busy == 0 && IsAppAsarPath(name)) {
        g_busy++;
        HANDLE h = g_trueCreateFileW(g_patchAsar, access, share, sa, disp, flags, tmpl);
        g_busy--;
        if (h != INVALID_HANDLE_VALUE) return h;
    }
    return g_trueCreateFileW(name, access, share, sa, disp, flags, tmpl);
}

static HANDLE WINAPI DetourCreateFile2(LPCWSTR name, DWORD access, DWORD share, DWORD disp, LPVOID params) {
    if (!g_trueCreateFile2) return INVALID_HANDLE_VALUE;
    if (g_redirect && g_busy == 0 && IsAppAsarPath(name)) {
        g_busy++;
        HANDLE h = g_trueCreateFile2(g_patchAsar, access, share, disp, params);
        g_busy--;
        if (h != INVALID_HANDLE_VALUE) return h;
    }
    return g_trueCreateFile2(name, access, share, disp, params);
}

static void PatchIAT(HMODULE mod) {
    if (!mod) return;
    auto dos = (PIMAGE_DOS_HEADER)mod;
    if (dos->e_magic != IMAGE_DOS_SIGNATURE) return;
    auto nt = (PIMAGE_NT_HEADERS64)((BYTE *)mod + dos->e_lfanew);
    if (nt->Signature != IMAGE_NT_SIGNATURE) return;
    if (nt->OptionalHeader.Magic != IMAGE_NT_OPTIONAL_HDR64_MAGIC) return;

    auto &dir = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
    if (dir.VirtualAddress == 0 || dir.Size == 0) return;

    auto imp = (PIMAGE_IMPORT_DESCRIPTOR)((BYTE *)mod + dir.VirtualAddress);
    for (; imp->Name; ++imp) {
        if (imp->OriginalFirstThunk == 0) continue;
        auto thunk = (PIMAGE_THUNK_DATA64)((BYTE *)mod + imp->FirstThunk);
        auto orig = (PIMAGE_THUNK_DATA64)((BYTE *)mod + imp->OriginalFirstThunk);
        for (; thunk->u1.Function; ++thunk, ++orig) {
            if (IMAGE_SNAP_BY_ORDINAL64(orig->u1.Ordinal)) continue;
            auto byname = (PIMAGE_IMPORT_BY_NAME)((BYTE *)mod + orig->u1.AddressOfData);
            const char *fn = (const char *)byname->Name;
            void *replacement = nullptr;
            if (strcmp(fn, "CreateFileW") == 0) {
                if (g_trueCreateFileW) replacement = (void *)DetourCreateFileW;
            } else if (strcmp(fn, "CreateFile2") == 0) {
                if (g_trueCreateFile2) replacement = (void *)DetourCreateFile2;
            }
            if (!replacement) continue;
            if ((void *)thunk->u1.Function == replacement) continue;
            DWORD old = 0;
            if (!VirtualProtect(&thunk->u1.Function, sizeof(void *), PAGE_READWRITE, &old)) continue;
            thunk->u1.Function = (ULONG_PTR)replacement;
            VirtualProtect(&thunk->u1.Function, sizeof(void *), old, &old);
        }
    }
}

static DWORD WINAPI Worker(LPVOID) {
    g_trueCreateFileW = (PFN_CreateFileW)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "CreateFileW");
    g_trueCreateFile2 = (PFN_CreateFile2)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "CreateFile2");

    HMODULE self = nullptr;
    if (GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                           (LPCWSTR)(void *)&DllMain, &self)) {
        GetModuleFileNameW(self, g_selfPath, MAX_PATH);
    }

    RefreshRedirectState();
    HMODULE exe = GetModuleHandleW(nullptr);
    PatchIAT(exe);
    // the loader may still fill IAT slots after our DllMain; keep re-patching
    for (int i = 0; i < 400; i++) {
        PatchIAT(exe);
        Sleep(0);
    }

    wchar_t msg[1600];
    swprintf(msg, 1600, L"loaded pid=%lu redirect=%ld appAsar=%ls stamp=%ls patch=%ls",
             GetCurrentProcessId(), (long)g_redirect, g_appAsar, g_stampPath, g_patchAsar);
    Log(msg);

    wchar_t appDir[MAX_PATH];
    lstrcpynW(appDir, g_appAsar, MAX_PATH);
    wchar_t *s = wcsrchr(appDir, L'\\');
    if (s) *s = 0;              // ...\resources\app.asar -> ...\resources
    s = wcsrchr(appDir, L'\\');
    if (s) *s = 0;              // ...\resources -> app root

    for (;;) {
        Sleep(4000);
        RefreshRedirectState();
        HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPMODULE | TH32CS_SNAPMODULE32, GetCurrentProcessId());
        if (snap == INVALID_HANDLE_VALUE) continue;
        MODULEENTRY32W me;
        ZeroMemory(&me, sizeof(me));
        me.dwSize = sizeof(me);
        if (Module32FirstW(snap, &me)) {
            do {
                if (me.hModule == exe) continue;
                if (g_selfPath[0] && EqNoCase(me.szExePath, g_selfPath)) continue;
                if (!PrefixNoCase(me.szExePath, appDir)) continue;
                PatchIAT(me.hModule);
            } while (Module32NextW(snap, &me));
        }
        CloseHandle(snap);
    }
    return 0;
}

BOOL WINAPI DllMain(HMODULE self, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(self);
        g_trueCreateFileW = (PFN_CreateFileW)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "CreateFileW");
        g_trueCreateFile2 = (PFN_CreateFile2)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "CreateFile2");
        BuildPaths();
        PatchIAT(GetModuleHandleW(nullptr));
        HANDLE t = CreateThread(nullptr, 0, Worker, nullptr, 0, nullptr);
        if (t) CloseHandle(t);
    }
    return TRUE;
}


