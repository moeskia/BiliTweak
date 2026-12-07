#include <windows.h>
#include <stdio.h>
typedef DWORD (WINAPI *PFN_SIZEW)(LPCWSTR, LPDWORD);
typedef BOOL  (WINAPI *PFN_INFOW)(LPCWSTR, DWORD, DWORD, LPVOID);
typedef BOOL  (WINAPI *PFN_QUERYW)(LPCVOID, LPCWSTR, LPVOID *, PUINT);
int wmain(void){
 HMODULE h=LoadLibraryExW(L"D:\\projects\\c\\bili\\app-test\\version.dll",NULL,LOAD_WITH_ALTERED_SEARCH_PATH);
 PFN_SIZEW size=(PFN_SIZEW)GetProcAddress(h,"GetFileVersionInfoSizeW");
 PFN_INFOW info=(PFN_INFOW)GetProcAddress(h,"GetFileVersionInfoW");
 PFN_QUERYW query=(PFN_QUERYW)GetProcAddress(h,"VerQueryValueW");
 DWORD handle=0; DWORD n=size(L"C:\\Windows\\System32\\notepad.exe",&handle);
 void*buf=malloc(n); info(L"C:\\Windows\\System32\\notepad.exe",0,n,buf);
 void*val=NULL; UINT len=0;
 BOOL ok=query(buf,L"\\",(void**)&val,&len);
 printf("root query ok=%d len=%u sig=%08x\n",ok,len,val?*(DWORD*)val:0);
 wchar_t key[256]; void*tr=NULL; UINT tl=0;
 if(query(buf,L"\\VarFileInfo\\Translation",(void**)&tr,&tl)&&tl>=4){
   WORD *w=(WORD*)tr; swprintf(key,256,L"\\StringFileInfo\\%04x%04x\\FileDescription",w[0],w[1]);
   void*v2=NULL; UINT l2=0;
   BOOL ok2=query(buf,key,(void**)&v2,&l2);
   printf("str query ok=%d key=%ls val=%ls\n",ok2,key,v2?(wchar_t*)v2:L"(null)");
 } else printf("no translation\n");
 return 0;
}
