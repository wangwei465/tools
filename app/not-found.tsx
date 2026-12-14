import Link from "next/link";

export default function NotFound() {
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "32px",
      }}
    >
      <div
        style={{
          maxWidth: "420px",
          width: "100%",
          background: "var(--bg-card)",
          border: "1px solid var(--border)",
          borderRadius: "10px",
          padding: "24px",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
        }}
      >
        <h2 style={{ fontSize: "16px", fontWeight: 600, color: "var(--text-primary)" }}>
          404 - 页面不存在
        </h2>
        <p style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
          未找到对应的工具页面，请通过顶部导航切换或返回默认工具。
        </p>
        <div>
          <Link
            href="/compare"
            style={{
              display: "inline-block",
              padding: "6px 14px",
              borderRadius: "6px",
              background: "var(--accent)",
              color: "#fff",
              textDecoration: "none",
              fontSize: "13px",
            }}
          >
            返回数据比对
          </Link>
        </div>
      </div>
    </div>
  );
}
