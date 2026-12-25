import { useEffect, useMemo, useRef } from "react";
import { formatClock } from "../services/format";
import type { LogLine } from "../types";

interface TerminalViewProps {
  logs: LogLine[];
  autoScroll?: boolean;
  search?: string;
  showTaskName?: (line: LogLine, index: number) => string | null;
  emptyText?: string;
  className?: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderHighlighted(text: string, keyword: string) {
  if (!keyword) return text;
  const regex = new RegExp(`(${escapeRegExp(keyword)})`, "ig");
  const parts = text.split(regex);
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <mark key={index} className="log-mark">
        {part}
      </mark>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

export default function TerminalView({
  logs,
  autoScroll = true,
  search = "",
  showTaskName,
  emptyText = "等待执行...",
  className = "",
}: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const keyword = search.trim();

  useEffect(() => {
    if (!autoScroll) return;
    const el = containerRef.current;
    if (!el) return;
    // 等浏览器完成本次渲染布局后再滚动到底部。
    const frame = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [logs, autoScroll, keyword]);

  const content = useMemo(() => {
    if (logs.length === 0) {
      return (
        <div className="flex h-full items-center justify-center text-[12.5px] text-[#5b7268]">{emptyText}</div>
      );
    }
    return (
      <div className="py-2">
        {logs.map((line, index) => {
          const taskName = showTaskName ? showTaskName(line, index) : null;
          return (
            <div key={index} className={`log-line log-${line.level}`}>
              <span className="log-time">{formatClock(line.ts)}</span>
              {taskName ? <span className="log-step-tag">[{taskName}]</span> : null}
              <span className="log-step-tag">{line.step || "-"}</span>
              <span className="log-text">{renderHighlighted(line.text, keyword)}</span>
            </div>
          );
        })}
      </div>
    );
  }, [logs, keyword, showTaskName, emptyText]);

  return (
    <div ref={containerRef} className={`terminal min-h-0 flex-1 overflow-auto rounded-[6px] ${className}`}>
      {content}
    </div>
  );
}
