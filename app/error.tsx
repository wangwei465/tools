"use client";

import Link from "next/link";

interface ErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function GlobalError({ error, reset }: ErrorProps) {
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
          maxWidth: "480px",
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
          页面渲染出现异常
        </h2>
        <p
          style={{
            fontSize: "13px",
            color: "var(--text-secondary)",
            wordBreak: "break-word",
          }}
        >
          {error.message || "发生未知错误，可重试或返回首页。"}
        </p>
        <div style={{ display: "flex", gap: "10px", marginTop: "6px" }}>
          <button
            type="button"
            onClick={reset}
            style={{
              padding: "6px 14px",
              borderRadius: "6px",
              border: "none",
              background: "var(--accent)",
              color: "#fff",
              cursor: "pointer",
              fontSize: "13px",
            }}
          >
            重试
          </button>
          <Link
            href="/compare"
            style={{
              padding: "6px 14px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              color: "var(--text-primary)",
              textDecoration: "none",
              fontSize: "13px",
            }}
          >
            返回首页
          </Link>
        </div>
      </div>
    </div>
  );
}
