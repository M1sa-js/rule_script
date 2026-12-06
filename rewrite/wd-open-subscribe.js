/*
[rewrite_local]
# WD-Gold 获取订阅开启凭证（访问产品详情页自动捕获 Cookie / UA / ServiceID）
^https?:\/\/wd-gold\.net\/clientarea\.php\?action=productdetails url script-request-header https://raw.githubusercontent.com/M1sa-js/rule_script/refs/heads/main/rewrite/wd-open-subscribe.js

[mitm]
hostname = wd-gold.net

[task_local]
# 定时开启订阅需手动添加到 Quantumult X 的 [task_local]
0 9 * * * https://raw.githubusercontent.com/M1sa-js/rule_script/refs/heads/main/rewrite/wd-open-subscribe.js, tag=WD-Gold 开启订阅, enabled=true
*/

const SCRIPT_NAME = "WD-Gold 开启订阅";
const STORAGE_KEY = "wd_open_subscribe_auth";

/**
 * Case-insensitive HTTP header lookup.
 */
function getHeader(headers, targetName) {
    if (!headers || typeof headers !== "object") return "";
    const lowerTarget = targetName.toLowerCase();
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === lowerTarget) {
            return headers[key] || "";
        }
    }
    return "";
}

/**
 * Extract numeric Serviceid or id from the clientarea URL.
 */
function extractServiceId(url) {
    if (!url) return "";
    const match = url.match(/[?&](?:Serviceid|id)=(\d+)/i);
    return match ? match[1] : "";
}

/**
 * Read stored authentication data from Quantumult X preferences.
 */
function readAuth() {
    try {
        const raw = $prefs.valueForKey(STORAGE_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
    } catch (e) {
        console.log(`${SCRIPT_NAME} 读取凭证失败: ${e}`);
        return null;
    }
}

/**
 * Persist authentication data into Quantumult X preferences.
 */
function saveAuth(auth) {
    try {
        return $prefs.setValueForKey(JSON.stringify(auth), STORAGE_KEY);
    } catch (e) {
        console.log(`${SCRIPT_NAME} 保存凭证失败: ${e}`);
        return false;
    }
}

/**
 * Summarize response body into a short notification-friendly string.
 */
function summarizeBody(body) {
    if (!body) return "空响应";
    const trimmed = String(body).trim();
    if (!trimmed) return "空响应";

    try {
        const json = JSON.parse(trimmed);
        const msg = json.message || json.msg || json.error || json.status || JSON.stringify(json);
        return String(msg).slice(0, 120);
    } catch (_) {
        const plain = trimmed.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
        return (plain || trimmed).slice(0, 120);
    }
}

/**
 * Rewrite mode: capture Cookie, User-Agent, and ServiceID from productdetails requests.
 */
function captureCredentials() {
    const url = $request.url || "";
    const headers = $request.headers || {};
    const cookie = getHeader(headers, "Cookie");
    const ua = getHeader(headers, "User-Agent");
    const serviceId = extractServiceId(url);

    if (!cookie || !serviceId || !/WHMCS/i.test(cookie)) {
        console.log(`${SCRIPT_NAME} 跳过捕获：缺少有效的 WHMCS Cookie 或 ServiceID`);
        $done({});
        return;
    }

    const existing = readAuth();
    if (
        existing &&
        existing.cookie === cookie &&
        existing.ua === ua &&
        existing.serviceId === serviceId
    ) {
        console.log(`${SCRIPT_NAME} 凭证未变化，跳过重复写入 (ServiceID: ${serviceId})`);
        $done({});
        return;
    }

    const ok = saveAuth({ cookie, ua, serviceId });
    if (ok) {
        console.log(`${SCRIPT_NAME} 凭证已更新 (ServiceID: ${serviceId})`);
        $notify(SCRIPT_NAME, "获取凭证成功", `ServiceID: ${serviceId}`);
    } else {
        console.log(`${SCRIPT_NAME} 凭证保存失败 (ServiceID: ${serviceId})`);
        $notify(SCRIPT_NAME, "获取凭证失败", "无法写入本地存储");
    }

    $done({});
}

/**
 * Task mode: send ActivateSublink request using stored credentials.
 */
function activateSubscribe() {
    const auth = readAuth();
    if (!auth || !auth.cookie || !auth.serviceId) {
        $notify(SCRIPT_NAME, "缺少凭证", "请先启用重写并访问 wd-gold.net 产品详情页获取凭证");
        $done();
        return;
    }

    const serviceId = auth.serviceId;
    const url = `https://wd-gold.net/clientarea.php?action=productdetails&id=${serviceId}&fuqingsocksAction=ActivateSublink&Serviceid=${serviceId}`;
    const headers = {
        "Accept": "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7,zh-TW;q=0.6",
        "Cache-Control": "no-cache",
        "Pragma": "no-cache",
        "Referer": `https://wd-gold.net/clientarea.php?action=productdetails&id=${serviceId}`,
        "X-Requested-With": "XMLHttpRequest",
        "Cookie": auth.cookie
    };

    // cf_clearance is bound to User-Agent, so replay the captured UA when available.
    if (auth.ua) {
        headers["User-Agent"] = auth.ua;
    }

    $task.fetch({ url, method: "GET", headers }).then(
        (response) => {
            const statusCode = response.statusCode;
            const body = response.body || "";
            console.log(`${SCRIPT_NAME} 响应状态: ${statusCode}, 内容前300字符: ${body.slice(0, 300)}`);

            if (statusCode === 403 || /cf-browser-verification|Just a moment|cloudflare/i.test(body)) {
                $notify(SCRIPT_NAME, "触发 Cloudflare 验证", "请重新访问 wd-gold.net 产品详情页刷新 Cookie");
            } else if (statusCode === 302 || /login\.php|dologin\.php|name=["']username["']/i.test(body)) {
                $notify(SCRIPT_NAME, "登录状态已失效", "请重新登录并访问产品详情页刷新 Cookie");
            } else if (statusCode >= 200 && statusCode < 300) {
                $notify(SCRIPT_NAME, "开启订阅请求成功", `HTTP ${statusCode} | ID: ${serviceId} | ${summarizeBody(body)}`);
            } else {
                $notify(SCRIPT_NAME, "开启订阅状态异常", `HTTP ${statusCode} | ${summarizeBody(body)}`);
            }
            $done();
        },
        (reason) => {
            const errMsg = reason && reason.error ? reason.error : String(reason);
            console.log(`${SCRIPT_NAME} 请求失败: ${errMsg}`);
            $notify(SCRIPT_NAME, "开启订阅请求失败", errMsg);
            $done();
        }
    );
}

if (typeof $request !== "undefined") {
    captureCredentials();
} else {
    activateSubscribe();
}
