import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { usePlayerStore } from "./stores/playerStore";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    async () =>
      ({ ok: true, json: async () => ({ data: [], nextCursor: null }) }) as Response,
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  usePlayerStore.setState({
    queue: [],
    current: null,
    isPlaying: false,
    volume: 0.8,
  });
});

describe("layout persistence", () => {
  it("does not remount the player slot when navigating between routes", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    const slot = screen.getByTestId("player-slot");
    expect(slot).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "about" }));
    expect(
      await screen.findByRole("heading", { name: "about" }),
    ).toBeInTheDocument();

    // Same DOM node survived navigation — the player never remounted.
    expect(screen.getByTestId("player-slot")).toBe(slot);

    await user.click(screen.getByRole("link", { name: "home" }));
    expect(await screen.findByRole("searchbox")).toBeInTheDocument();
    expect(screen.getByTestId("player-slot")).toBe(slot);
  });

  it("keeps the playing embed mounted across route changes", async () => {
    usePlayerStore.getState().play("https://bandcamp.com/EmbeddedPlayer/album=1");
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    const embed = screen.getByTestId("player-embed");
    expect(embed).toHaveAttribute("src", "https://bandcamp.com/EmbeddedPlayer/album=1");

    await user.click(screen.getByRole("link", { name: "about" }));
    expect(
      await screen.findByRole("heading", { name: "about" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("player-embed")).toBe(embed);
  });

  it("never renders a non-https embed from persisted state", () => {
    // localStorage is client-writable, so the queue is re-checked at render.
    usePlayerStore.getState().play("javascript:alert(1)");
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId("player-embed")).toBeNull();
    expect(screen.getByText("track unavailable")).toBeInTheDocument();
    // The slot still offers a way out of the bad track.
    expect(screen.getByRole("button", { name: "previous" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "next" })).toBeInTheDocument();
  });

  it("leaves an unusable persisted track when next is pressed", async () => {
    const user = userEvent.setup();
    usePlayerStore.setState({
      queue: ["http://old.example/embed", "https://bandcamp.com/EmbeddedPlayer/album=1"],
      current: "http://old.example/embed",
    });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByText("track unavailable")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "next" }));
    expect(screen.getByTestId("player-embed")).toHaveAttribute(
      "src",
      "https://bandcamp.com/EmbeddedPlayer/album=1",
    );
  });
});
