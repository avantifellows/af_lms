import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SchoolList from "./SchoolList";

const SCHOOLS = [
  { code: "49046", name: "JNV Chamarajanagar", toAdd: 4, alumni: 43 },
  { code: "14042", name: "JNV Hassan", toAdd: 0, alumni: 17 },
  { code: "59525", name: "JNV Adilabad", toAdd: 2, alumni: 9 },
];

const names = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("SchoolList", () => {
  it("lists every school with its counts, each linking to its page", () => {
    render(<SchoolList schools={SCHOOLS} />);
    expect(names()).toEqual(["JNV Chamarajanagar", "JNV Hassan", "JNV Adilabad"]);
    const hassan = screen.getByRole("link", { name: /JNV Hassan/ });
    expect(hassan).toHaveAttribute("href", "/alumni/14042");
    expect(hassan).toHaveTextContent("0 to add");
    expect(hassan).toHaveTextContent("17 alumni");
  });

  it("searches by name words in any order, or by code", () => {
    render(<SchoolList schools={SCHOOLS} />);
    const search = screen.getByLabelText("Search schools");
    fireEvent.change(search, { target: { value: "hassan jnv" } });
    expect(names()).toEqual(["JNV Hassan"]);
    expect(screen.getByText("1 of 3 schools match")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "5952" } });
    expect(names()).toEqual(["JNV Adilabad"]);
    fireEvent.change(search, { target: { value: "pune" } });
    expect(names()).toEqual([]);
    expect(screen.getByText("No school matches “pune”.")).toBeInTheDocument();
  });

  it("draws the first 48 cards until Show all; a search looks through every school", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ code: String(10000 + i), name: `School ${i}`, toAdd: 0, alumni: 1 }));
    render(<SchoolList schools={many} />);
    expect(names()).toHaveLength(48);
    fireEvent.change(screen.getByLabelText("Search schools"), { target: { value: "School 59" } });
    expect(names()).toEqual(["School 59"]);
    fireEvent.change(screen.getByLabelText("Search schools"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Show all 60 schools →" }));
    expect(names()).toHaveLength(60);
    expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();
  }, 20_000); // 60 cards render slowly when every suite runs at once
});
