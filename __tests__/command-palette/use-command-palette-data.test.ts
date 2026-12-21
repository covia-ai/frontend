import { act, renderHook, waitFor } from "@testing-library/react";
import { useCommandPaletteData } from "@/hooks/use-command-palette-data";
import { useVenues } from "@/hooks/use-venues";
import { useAuthStore } from "@/hooks/use-auth";
import { fetchVenueItems, type PaletteItem } from "@/lib/command-palette";

jest.mock("@/lib/command-palette", () => ({ fetchVenueItems: jest.fn() }));

const descriptor = { venueId: "v1", metadata: { name: "Test" }, baseUrl: "https://venue.example" };
const fetchItems = jest.mocked(fetchVenueItems);
const item: PaletteItem = {
  kind: "job", id: "j1", title: "first account", venueId: "v1",
  venueName: "Test", href: "/job/j1", requiresVenueSwitch: false,
};

it("reuses results on reopen but immediately hides them on an account change", async () => {
  useVenues.setState({ venues: [descriptor], selectedVenueId: "v1" });
  useAuthStore.setState({ authMap: { v1: { type: "bearer", did: "did:key:first", token: "fixture" } } });
  fetchItems.mockResolvedValueOnce({ items: [item], failed: false })
    .mockResolvedValueOnce({ items: [], failed: false });
  const { result, rerender } = renderHook((open) => useCommandPaletteData(open), { initialProps: true });
  await waitFor(() => expect(result.current.items).toEqual([item]));
  rerender(false);
  rerender(true);
  expect(result.current.items).toEqual([item]);
  expect(fetchItems).toHaveBeenCalledTimes(1);
  act(() => useAuthStore.setState({ authMap: {} }));
  expect(result.current.items).toEqual([]);
  await waitFor(() => expect(result.current.refreshing).toBe(false));
  expect(fetchItems).toHaveBeenCalledTimes(2);
  expect(result.current.items).toEqual([]);
});
