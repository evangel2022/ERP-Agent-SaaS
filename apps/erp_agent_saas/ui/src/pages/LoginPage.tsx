import { useEffect, useState } from "react";
import { Loader2, LogIn, ShieldCheck } from "lucide-react";
import { RobotAvatar } from "../components/copilot/RobotAvatar";
import { ApiError, request, setStoredUser, setToken } from "../lib/http";
import type { SessionUser } from "../lib/api";

/**
 * Login page (OSS 0.2.1 simple-login policy).
 *
 *  • plain email + password login against the local API.
 *  • local/demo installs ship with published demo accounts (see the hint
 *    table below); no forced first-login password change, no bootstrap file.
 *  • `mustChangePassword` is still returned by the API for compatibility but
 *    is NOT used to block the app; an operator may enable `FORCE_PASSWORD_CHANGE`
 *    and callers may still change their password from the app.
 */

interface LoginResponse {
  token: string;
  expiresAt: string;
  mustChangePassword?: boolean;
  user: SessionUser & { mustChangePassword?: boolean };
}

export function LoginPage({
  onLoggedIn,
}: {
  onLoggedIn: (user: { id: string; email: string; name: string; role: string }) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState<string>("");

  useEffect(() => {
    let alive = true;
    // OSS 0.3.4: show the running API version (public /api/health) on the login screen.
    fetch(`${(window as unknown as { __API_BASE__?: string }).__API_BASE__ ?? "http://127.0.0.1:8787"}/api/health`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d?.version) setVersion(String(d.version)); })
      .catch(() => { /* non-fatal */ });
    return () => { alive = false; };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!email.trim()) {
      setError("请输入邮箱");
      return;
    }
    if (!password) {
      setError("请输入密码");
      return;
    }
    setBusy(true);
    try {
      const res = await request<LoginResponse>("/api/auth/login", {
        method: "POST",
        body: { email: email.trim(), password },
      });
      setToken(res.token);
      setStoredUser(res.user);
      onLoggedIn(res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.status === 401 ? "邮箱或密码不正确" : err.message || "登录失败");
      } else {
        setError("无法连接本地 API 服务");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-card__brand">
          <span className="login-logo"><RobotAvatar size={34} mood="idle" /></span>
          <div>
            <div className="login-card__name">ERP Agent SaaS</div>
            <div className="login-card__sub">Open Source · 本地运行环境</div>
          </div>
        </div>

        <form className="login-form" onSubmit={submit}>
          <label className="field">
            <span className="field__label">邮箱</span>
            <input
              className="input"
              type="email"
              value={email}
              autoComplete="username"
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              required
            />
          </label>
          <label className="field">
            <span className="field__label">密码</span>
            <input
              className="input"
              type="password"
              value={password}
              autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入密码"
              required
            />
          </label>

          {error ? (
            <div className="login-error" role="alert">
              <ShieldCheck size={14} /> {error}
            </div>
          ) : null}

          <button className="btn btn--primary login-submit" type="submit" disabled={busy}>
            {busy ? <Loader2 size={14} className="spin" /> : <LogIn size={14} />}
            {busy ? "登录中…" : "登录"}
          </button>
        </form>

        <div className="login-hint">
          <div className="login-hint__title">本地演示账号（默认）</div>
          <table className="login-hint__table">
            <tbody>
              <tr><td>管理员（全部权限）</td><td className="mono">admin@northwind.local</td><td className="mono">admin12345</td></tr>
              <tr><td>销售</td><td className="mono">sales@northwind.local</td><td className="mono">demo12345</td></tr>
              <tr><td>财务</td><td className="mono">finance@northwind.local</td><td className="mono">demo12345</td></tr>
              <tr><td>采购</td><td className="mono">buyer@northwind.local</td><td className="mono">demo12345</td></tr>
              <tr><td>仓储</td><td className="mono">warehouse@northwind.local</td><td className="mono">demo12345</td></tr>
              <tr><td>运营 / 另一个租户</td><td className="mono">agent@northwind.local · admin@contoso.local</td><td className="mono">demo12345 · admin12345</td></tr>
            </tbody>
          </table>
          <p className="login-hint__note">
            以上为<strong>本地演示</strong>默认口令，方便开发与测试（<span className="mono">ADMIN_PASSWORD</span> /
            <span className="mono"> DEMO_PASSWORD</span> 可覆盖）。账号均以 scrypt 哈希存储；身份认证、RBAC 与租户隔离由后端校验。
            <strong>生产部署</strong>请设置 <span className="mono">DEPLOYMENT_MODE=production</span> 并提供自己的管理员口令，切勿在公网使用演示口令。
          </p>
          {version ? (
            <p className="login-hint__note" data-testid="login-version">ERP Agent SaaS · 版本 <span className="mono">v{version}</span></p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

