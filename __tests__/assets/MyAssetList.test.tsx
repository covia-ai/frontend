import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { usePinnedAssets } from '@/hooks/use-pinned-assets';

// Mock heavy child components so this test stays focused on MyAssetList's
// own fetch / client-side-filter logic, mirroring AssetList.test.tsx.
jest.mock('@/components/AssetCard', () => ({
  AssetCard: ({ asset }: any) => (
    <div data-testid="asset-card" data-id={asset.id} data-content-type={asset.metadata?.content?.contentType}>
      {asset.metadata?.name ?? asset.id}
    </div>
  ),
}));

const mockVenue: any = {
  venueId: 'venue-1',
  metadata: { name: 'Test Venue' },
  assets: {
    listMine: jest.fn(),
  },
};

jest.mock('@/hooks/use-venues', () => ({
  useVenues: () => ({ venues: [mockVenue], addVenue: jest.fn() }),
}));
jest.mock('@/hooks/use-resolved-venue', () => ({
  useResolvedVenueContext: () => ({
    descriptor: mockVenue,
    venue: mockVenue,
    auth: { type: 'keypair' },
    isAuthenticated: true,
    status: 'ready',
    error: null,
  }),
}));

import { MyAssetList } from '@/components/MyAssetList';

describe('MyAssetList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    act(() => usePinnedAssets.setState({ pinned: [] }));
    mockVenue.assets.listMine.mockResolvedValue({
      items: [
        { id: 'm1', name: 'My First Doc', type: 'document', description: 'x' },
        { id: 'm2', name: 'My Second Doc', type: 'document', description: 'y' },
      ],
      total: 2,
      offset: 0,
      limit: 1000,
    });
  });

  it('fetches and displays the caller\'s own assets once', async () => {
    render(<MyAssetList />);
    await waitFor(() => expect(screen.getAllByTestId('asset-card')).toHaveLength(2));
    expect(mockVenue.assets.listMine).toHaveBeenCalledTimes(1);
    expect(screen.getByText('My First Doc')).toBeInTheDocument();
    expect(screen.getByText('My Second Doc')).toBeInTheDocument();
  });

  it('identifies each asset by the owner\'s address the venue returns', async () => {
    mockVenue.assets.listMine.mockResolvedValue({
      items: [{ id: 'ab12', ref: 'did:key:zUser/a/ab12', name: 'Mine' }],
      total: 1,
      offset: 0,
      limit: 1000,
    });
    render(<MyAssetList />);
    expect(await screen.findByTestId('asset-card')).toHaveAttribute('data-id', 'did:key:zUser/a/ab12');
  });

  it('reads each asset\'s metadata in the same request, so cards show what it is', async () => {
    mockVenue.assets.listMine.mockResolvedValue({
      items: [{ id: 'ab12', ref: 'did:key:zUser/a/ab12', name: 'Notes', metadata: { name: 'Notes', content: { contentType: 'text/plain' } } }],
      total: 1,
      offset: 0,
      limit: 1000,
    });
    render(<MyAssetList />);

    expect(await screen.findByTestId('asset-card')).toHaveAttribute('data-content-type', 'text/plain');
    expect(mockVenue.assets.listMine).toHaveBeenCalledWith({ expand: 'metadata', offset: 0, limit: 1000 });
  });

  it('shows an empty state when the caller owns nothing', async () => {
    mockVenue.assets.listMine.mockResolvedValue({ items: [], total: 0, offset: 0, limit: 1000 });
    render(<MyAssetList />);
    await waitFor(() =>
      expect(screen.getByText("You haven't created or pinned any assets yet.")).toBeInTheDocument(),
    );
  });

  it("doesn't claim the caller owns nothing when the list failed", async () => {
    mockVenue.assets.listMine.mockRejectedValue(new Error('Asset store unavailable'));
    render(<MyAssetList />);

    await waitFor(() => expect(mockVenue.assets.listMine).toHaveBeenCalled());
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    expect(screen.queryByText("You haven't created or pinned any assets yet.")).not.toBeInTheDocument();
  });

  it('filters live as you type in the search box, without refetching', async () => {
    const user = userEvent.setup();
    render(<MyAssetList />);
    await waitFor(() => expect(screen.getAllByTestId('asset-card')).toHaveLength(2));

    await user.type(screen.getByPlaceholderText('Type keyword to search…'), 'First');

    await waitFor(() => expect(screen.getAllByTestId('asset-card')).toHaveLength(1));
    expect(screen.getByText('My First Doc')).toBeInTheDocument();
    expect(screen.queryByText('My Second Doc')).not.toBeInTheDocument();
    expect(mockVenue.assets.listMine).toHaveBeenCalledTimes(1);
  });

  it('shows a no-match message distinct from the empty-owner state', async () => {
    const user = userEvent.setup();
    render(<MyAssetList />);
    await waitFor(() => expect(screen.getAllByTestId('asset-card')).toHaveLength(2));

    await user.type(screen.getByPlaceholderText('Type keyword to search…'), 'nonexistent');

    await waitFor(() =>
      expect(screen.getByText('No artifacts match this search.')).toBeInTheDocument(),
    );
  });

  it('surfaces a pinned asset ahead of unpinned ones, scoped to the current venue', async () => {
    act(() => usePinnedAssets.getState().pin(mockVenue.venueId, 'm2'));

    render(<MyAssetList />);
    await waitFor(() => expect(screen.getAllByTestId('asset-card')).toHaveLength(2));

    const names = screen.getAllByTestId('asset-card').map((el) => el.textContent);
    expect(names).toEqual(['My Second Doc', 'My First Doc']);
  });

  it('ignores pins recorded against a different venue', async () => {
    act(() => usePinnedAssets.getState().pin('some-other-venue', 'm2'));

    render(<MyAssetList />);
    await waitFor(() => expect(screen.getAllByTestId('asset-card')).toHaveLength(2));

    const names = screen.getAllByTestId('asset-card').map((el) => el.textContent);
    expect(names).toEqual(['My First Doc', 'My Second Doc']);
  });
});
