"use client";

import Link from "next/link";

interface GameCardProps {
  title: string;
  description: string;
  href: string;
  icon: string;
  stats?: { label: string; value: string }[];
  accentColor?: "red" | "gold";
}

export function GameCard({
  title,
  description,
  href,
  icon,
  stats,
  accentColor = "red",
}: GameCardProps) {
  const borderHover =
    accentColor === "gold"
      ? "hover:border-gold-primary"
      : "hover:border-red-primary";

  const iconBg =
    accentColor === "gold"
      ? "bg-gold-primary/10 text-gold-primary"
      : "bg-red-primary/10 text-red-primary";

  return (
    <Link href={href} className="group block rounded-xl focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark">
      <div
        className={`h-full rounded-xl border border-border bg-bg-card p-6 transition-[border-color,background-color] duration-200 ${borderHover} hover:bg-bg-surface`}
      >
        <div className="flex items-start gap-4">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-2xl ${iconBg}`}
          >
            {icon}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-[var(--font-space-grotesk)] text-lg font-bold text-text-primary group-hover:text-gold-primary transition-colors">
              {title}
            </h3>
            <p className="mt-1 text-sm text-text-muted">{description}</p>
          </div>
        </div>

        {stats && stats.length > 0 && (
          <div className="mt-4 flex gap-4 border-t border-border pt-4">
            {stats.map((stat) => (
              <div key={stat.label}>
                <div className="text-xs text-text-muted">{stat.label}</div>
                <div className="text-sm font-semibold text-gold-primary">
                  {stat.value}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Link>
  );
}
