import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PortalTabs } from "./Portal";
import { Countdown } from "./Appointments";
afterEach(cleanup);
it("wraps focus from the first tab to the last", () => {
  const select = vi.fn();
  render(
    <PortalTabs tabs={["Drives", "Inbox"]} active="Drives" select={select} />,
  );
  fireEvent.keyDown(screen.getByRole("tab", { name: "Drives" }), {
    key: "ArrowLeft",
  });
  expect(select).toHaveBeenCalledWith("Inbox");
  expect(document.activeElement).toBe(
    screen.getByRole("tab", { name: "Inbox" }),
  );
});
it("defers expiry to the server when the displayed timer ends", () => {
  render(<Countdown until="2025-01-01T00:00:00Z" />);
  expect(screen.getByText("Checking expiry…")).toBeTruthy();
});
