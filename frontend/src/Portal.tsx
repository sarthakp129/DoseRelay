import { Component, type ReactNode } from "react";

export class PortalBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main role="alert">
          <h1>Unable to display your appointments</h1>
          <p>Reload to check your current booking before trying again.</p>
          <button onClick={() => location.reload()}>Reload</button>
        </main>
      );
    return this.props.children;
  }
}

export function PortalTabs({
  tabs,
  active,
  select,
}: {
  tabs: string[];
  active: string;
  select: (t: string) => void;
}) {
  return (
    <nav role="tablist" aria-label="Portal">
      {tabs.map((label, i) => (
        <button
          type="button"
          key={label}
          id={"tab-" + i}
          role="tab"
          aria-controls="portal-panel"
          aria-selected={label === active}
          tabIndex={label === active ? 0 : -1}
          onClick={() => select(label)}
          onKeyDown={(e) => {
            const target = (
              {
                ArrowLeft: (i + tabs.length - 1) % tabs.length,
                ArrowRight: (i + 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1,
              } as Record<string, number>
            )[e.key];
            if (target === undefined) return;
            e.preventDefault();
            select(tabs[target]);
            document.getElementById("tab-" + target)?.focus();
          }}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}
