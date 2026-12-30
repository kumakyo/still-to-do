// 公開前に決める値をここに集める。
export const APP_NAME = "Still To Do";
export const APP_VERSION = "1.0.0";
// Microsoft Store の商品ページ。Store に登録して ID が決まったら入れる (空の間はリンクを出さない)
export const STORE_URL = "";
// パートナー センターで作るアドオン (買い切り) の ID
export const PRO_SKU = "pro";
// Pro でなくても作れるリストの数 (最初からある「Tasks」は数えない)。取り込みで増える分は数に関係なく入る
export const FREE_LISTS = 5;

// Microsoft アカウントから直接取り込む機能。アプリの登録 (Microsoft Entra) で決まる ID を入れるまでは画面に出さない。
// 手順は store/microsoft-account-import.txt
export const MS_CLIENT_ID = "";
export const MS_AUTHORITY = "https://login.microsoftonline.com/common/oauth2/v2.0";
export const MS_GRAPH = "https://graph.microsoft.com/v1.0";
