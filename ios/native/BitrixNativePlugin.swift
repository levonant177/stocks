import Foundation
import UIKit
import WebKit
import Capacitor

@objc(BitrixNativePlugin)
public class BitrixNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BitrixNativePlugin"
    public let jsName = "BitrixNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "login", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "logout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "rest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "uploadDiskFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openExternal", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "notify", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getVersion", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkUpdate", returnType: CAPPluginReturnPromise)
    ]

    private let sessionKey = "b24_ios_session_json"

    private func loadSession() -> [String: String]? {
        guard let raw = UserDefaults.standard.string(forKey: sessionKey),
              let data = raw.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: String] else {
            return nil
        }
        return obj
    }

    private func saveSession(_ obj: [String: String]) {
        if let data = try? JSONSerialization.data(withJSONObject: obj),
           let raw = String(data: data, encoding: .utf8) {
            UserDefaults.standard.set(raw, forKey: sessionKey)
        }
    }

    @objc func getSession(_ call: CAPPluginCall) {
        if let sess = loadSession() {
            call.resolve(["session": sess])
        } else {
            call.resolve(["session": NSNull()])
        }
    }

    @objc func logout(_ call: CAPPluginCall) {
        UserDefaults.standard.removeObject(forKey: sessionKey)
        DispatchQueue.main.async {
            let store = WKWebsiteDataStore.default()
            let types = WKWebsiteDataStore.allWebsiteDataTypes()
            store.removeData(ofTypes: types, modifiedSince: Date(timeIntervalSince1970: 0)) {
                call.resolve(["ok": true])
            }
        }
    }

    @objc func login(_ call: CAPPluginCall) {
        let rawDomain = (call.getString("domain") ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "https://", with: "")
            .replacingOccurrences(of: "http://", with: "")
            .components(separatedBy: "/").first ?? ""

        if rawDomain.isEmpty || !rawDomain.contains(".") {
            call.resolve(["error": "Введите корректный домен, например company.bitrix24.ru"])
            return
        }

        DispatchQueue.main.async {
            let vc = BitrixLoginViewController(domain: rawDomain) { [weak self] result in
                if let sess = result["session"] as? [String: String] {
                    self?.saveSession(sess)
                }
                call.resolve(result)
            }
            let nav = UINavigationController(rootViewController: vc)
            nav.modalPresentationStyle = .fullScreen
            self.bridge?.viewController?.present(nav, animated: true)
        }
    }

    @objc func rest(_ call: CAPPluginCall) {
        guard let sess = loadSession(),
              let domain = sess["portalDomain"],
              let sessid = sess["sessid"],
              let cookies = sess["cookies"] else {
            call.resolve(["error": "SESSION_EXPIRED", "message": "Не выполнен вход в Битрикс24"])
            return
        }

        let rawMethod = call.getString("method") ?? ""
        let normalized = rawMethod.hasSuffix(".json") ? rawMethod : "\(rawMethod).json"
        let httpMethod = (call.getString("httpMethod") ?? "POST").uppercased()
        let paramsObj = call.getObject("params") ?? [:]

        var items: [URLQueryItem] = [URLQueryItem(name: "sessid", value: sessid)]
        for (k, v) in paramsObj {
            if let arr = v as? [Any] {
                for elem in arr {
                    items.append(URLQueryItem(name: k, value: "\(elem)"))
                }
            } else if !(v is NSNull) {
                items.append(URLQueryItem(name: k, value: "\(v)"))
            }
        }

        let urlString = "https://\(domain)/rest/\(normalized)"
        var req: URLRequest

        if httpMethod == "GET" {
            var comps = URLComponents(string: urlString)!
            comps.queryItems = items
            guard let finalUrl = comps.url else {
                call.resolve(["error": "NETWORK_ERROR", "message": "Некорректный URL"])
                return
            }
            req = URLRequest(url: finalUrl)
            req.httpMethod = "GET"
        } else {
            guard let finalUrl = URL(string: urlString) else {
                call.resolve(["error": "NETWORK_ERROR", "message": "Некорректный URL"])
                return
            }
            req = URLRequest(url: finalUrl)
            req.httpMethod = "POST"
            var comps = URLComponents()
            comps.queryItems = items
            let bodyStr = comps.percentEncodedQuery ?? ""
            req.httpBody = bodyStr.data(using: .utf8)
            req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        }

        req.setValue(cookies, forHTTPHeaderField: "Cookie")
        req.setValue(sessid, forHTTPHeaderField: "X-Bitrix-Csrf-Token")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1", forHTTPHeaderField: "User-Agent")

        URLSession.shared.dataTask(with: req) { data, response, error in
            if let error = error {
                call.resolve(["error": "NETWORK_ERROR", "message": error.localizedDescription])
                return
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 401 || status == 403 || (status >= 300 && status < 400) {
                call.resolve(["error": "SESSION_EXPIRED", "message": "Сессия истекла (HTTP \(status))"])
                return
            }
            guard let data = data, let text = String(data: data, encoding: .utf8) else {
                call.resolve(["error": "NETWORK_ERROR", "message": "Пустой ответ сервера"])
                return
            }
            if text.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("<") {
                call.resolve(["error": "SESSION_EXPIRED", "message": "Портал вернул страницу входа"])
                return
            }
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                call.resolve(json)
            } else {
                call.resolve(["error": "PARSE_ERROR", "message": "Не удалось разобрать JSON"])
            }
        }.resume()
    }

    @objc func uploadDiskFile(_ call: CAPPluginCall) {
        guard let sess = loadSession(),
              let sessid = sess["sessid"],
              let cookies = sess["cookies"],
              let uploadUrlStr = call.getString("uploadUrl"),
              let uploadUrl = URL(string: uploadUrlStr),
              let b64 = call.getString("base64Data"),
              let fileData = Data(base64Encoded: b64) else {
            call.resolve(["error": "UPLOAD_ERROR", "message": "Некорректные данные для загрузки"])
            return
        }

        let fieldName = call.getString("fieldName") ?? "file"
        let fileName = call.getString("fileName") ?? "photo.jpg"
        let mimeType = call.getString("mimeType") ?? "image/jpeg"
        let boundary = "Boundary-\(UUID().uuidString)"

        var body = Data()
        body.append("--\(boundary)\r\n".data(using: .utf8)!)
        body.append("Content-Disposition: form-data; name=\"\(fieldName)\"; filename=\"\(fileName)\"\r\n".data(using: .utf8)!)
        body.append("Content-Type: \(mimeType)\r\n\r\n".data(using: .utf8)!)
        body.append(fileData)
        body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)

        var req = URLRequest(url: uploadUrl)
        req.httpMethod = "POST"
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        req.setValue(cookies, forHTTPHeaderField: "Cookie")
        req.setValue(sessid, forHTTPHeaderField: "X-Bitrix-Csrf-Token")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.httpBody = body

        URLSession.shared.dataTask(with: req) { data, response, error in
            if let error = error {
                call.resolve(["error": "UPLOAD_ERROR", "message": error.localizedDescription])
                return
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard let data = data else {
                call.resolve(["error": "UPLOAD_ERROR", "message": "Пустой ответ HTTP \(status)"])
                return
            }
            if status < 200 || status >= 300 {
                let txt = String(data: data, encoding: .utf8) ?? ""
                call.resolve(["error": "UPLOAD_ERROR", "message": "HTTP \(status): \(txt.prefix(180))"])
                return
            }
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                call.resolve(json)
            } else {
                call.resolve(["error": "UPLOAD_ERROR", "message": "Некорректный JSON ответа"])
            }
        }.resume()
    }

    @objc func openExternal(_ call: CAPPluginCall) {
        var raw = (call.getString("url") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if raw.hasPrefix("/"), let domain = loadSession()?["portalDomain"] {
            raw = "https://\(domain)\(raw)"
        }
        if let url = URL(string: raw) {
            DispatchQueue.main.async {
                UIApplication.shared.open(url)
            }
        }
        call.resolve(["ok": true])
    }

    @objc func notify(_ call: CAPPluginCall) {
        call.resolve(["ok": true])
    }

    @objc func getVersion(_ call: CAPPluginCall) {
        let ver = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"
        call.resolve(["version": ver])
    }

    @objc func checkUpdate(_ call: CAPPluginCall) {
        let current = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"
        guard let url = URL(string: "https://api.github.com/repos/levonant177/stocks/releases?per_page=30") else {
            call.resolve(["currentVersion": current, "hasUpdate": false])
            return
        }
        var req = URLRequest(url: url)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("Bitrix24Workspace-iOS/\(current)", forHTTPHeaderField: "User-Agent")

        URLSession.shared.dataTask(with: req) { data, _, error in
            if let error = error {
                call.resolve(["currentVersion": current, "hasUpdate": false, "error": error.localizedDescription])
                return
            }
            guard let data = data,
                  let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
                call.resolve(["currentVersion": current, "hasUpdate": false])
                return
            }
            let iosReleases = list.filter {
                let tag = ($0["tag_name"] as? String ?? "").lowercased()
                let draft = ($0["draft"] as? Bool) ?? false
                return !draft && tag.hasPrefix("ios-v")
            }
            guard let latest = iosReleases.first else {
                call.resolve(["currentVersion": current, "hasUpdate": false])
                return
            }
            let tagName = latest["tag_name"] as? String ?? ""
            let latestVer = tagName.replacingOccurrences(of: "ios-v", with: "", options: .caseInsensitive)
            let hasUpdate = latestVer.compare(current, options: .numeric) == .orderedDescending
            let assets = (latest["assets"] as? [[String: Any]]) ?? []
            let ipa = assets.first { ($0["name"] as? String ?? "").lowercased().hasSuffix(".ipa") }
            call.resolve([
                "currentVersion": current,
                "hasUpdate": hasUpdate,
                "latestVersion": latestVer,
                "tagName": tagName,
                "name": latest["name"] as? String ?? tagName,
                "body": latest["body"] as? String ?? "",
                "htmlUrl": latest["html_url"] as? String ?? "https://github.com/levonant177/stocks/releases",
                "downloadUrl": ipa?["browser_download_url"] as? String ?? NSNull(),
                "assetName": ipa?["name"] as? String ?? "Bitrix24Workspace-iOS.ipa",
                "assetSize": ipa?["size"] as? Int ?? 0
            ])
        }.resume()
    }
}

private class BitrixLoginViewController: UIViewController, WKNavigationDelegate {
    private let domain: String
    private let onComplete: ([String: Any]) -> Void
    private var webView: WKWebView!
    private var finished = false
    private var timer: Timer?

    init(domain: String, onComplete: @escaping ([String: Any]) -> Void) {
        self.domain = domain
        self.onComplete = onComplete
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Вход в \(domain)"
        view.backgroundColor = .systemBackground
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: "Закрыть",
            style: .plain,
            target: self,
            action: #selector(cancelTapped)
        )

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        view.addSubview(webView)

        if let url = URL(string: "https://\(domain)/") {
            webView.load(URLRequest(url: url))
        }

        timer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
            self?.tryCaptureSession()
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        timer?.invalidate()
    }

    @objc private func cancelTapped() {
        finish(["error": "Окно входа закрыто"])
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        tryCaptureSession()
    }

    private func tryCaptureSession() {
        guard !finished else { return }
        guard let host = webView.url?.host?.lowercased(),
              host == domain.lowercased() else { return }

        let js = """
        (function() {
          try {
            if (window.BX && typeof BX.message === 'function') {
              var sid = BX.message('bitrix_sessid') || '';
              var uid = String(BX.message('USER_ID') || '');
              if (sid && uid && uid !== '0') return sid + '|' + uid;
            }
          } catch (e) {}
          return '';
        })();
        """

        webView.evaluateJavaScript(js) { [weak self] val, _ in
            guard let self = self, !self.finished, let raw = val as? String, !raw.isEmpty else { return }
            let parts = raw.split(separator: "|", maxSplits: 1).map(String.init)
            guard parts.count == 2, !parts[0].isEmpty, parts[1] != "0" else { return }

            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
                let matched = cookies.filter { self.domain.lowercased().hasSuffix($0.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()) }
                let cookieHeader = matched.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
                guard !cookieHeader.isEmpty else { return }
                let sess: [String: String] = [
                    "portalDomain": self.domain,
                    "sessid": parts[0],
                    "userId": parts[1],
                    "cookies": cookieHeader
                ]
                self.finish(["session": sess])
            }
        }
    }

    private func finish(_ result: [String: Any]) {
        guard !finished else { return }
        finished = true
        timer?.invalidate()
        DispatchQueue.main.async {
            self.dismiss(animated: true) {
                self.onComplete(result)
            }
        }
    }
}
