import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

jest.mock('@/components/admin-panel/TopBar', () => ({
  TopBar: () => <div data-testid="top-bar" />,
}));

const PRIV_HEX = 'a'.repeat(64);
const mockKeyAuth = {
  type: 'keypair',
  privateKeyHex: PRIV_HEX,
  did: 'did:key:z6MkTest',
};
// Signed in and hydrated by default; the redirect tests change these and
// must reset them.
let mockAuth: typeof mockKeyAuth | null = mockKeyAuth;
let mockHydrated = true;
let mockAuthState = { authMap: {}, accountsMap: {}, deviceKeys: [] as string[] };
jest.mock('@/hooks/use-auth', () => ({
  useCurrentAuth: () => mockAuth,
  useAuthHydrated: () => mockHydrated,
  // The page's hasAnyAccount selector runs against this minimal state.
  useAuthStore: (selector: (state: unknown) => unknown) => selector(mockAuthState),
}));
const mockReplace = jest.fn();
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
  usePathname: () => '/profile',
  useSearchParams: () => ({ get: jest.fn() }),
}));
// Null by default (sections needing a venue stay hidden); individual tests
// install a venue and must reset it.
let mockVenue: { venueId: string; metadata?: { name?: string }; didDocument: () => Promise<unknown> } | null = null;
jest.mock('@/hooks/use-authenticated-venue', () => ({
  useAuthenticatedVenue: () => mockVenue,
}));
jest.mock('@/components/AccountsPanel', () => ({
  AccountsPanel: () => <div data-testid="accounts-panel-stub" />,
}));
jest.mock('@/components/KeysPanel', () => ({
  KeysPanel: () => <div data-testid="keys-panel-stub" />,
}));

import ProfilePage from '@/app/(demo)/profile/page';

describe('ProfilePage private key', () => {
  it('conceals the private key by default and reveals only on toggle', async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);

    // Concealed: the raw hex must not be anywhere in the DOM.
    expect(screen.queryByText(PRIV_HEX)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(PRIV_HEX);

    await user.click(screen.getByTestId('secret-field-reveal'));
    expect(screen.getByTestId('secret-field-value')).toHaveTextContent(PRIV_HEX);

    await user.click(screen.getByTestId('secret-field-reveal'));
    expect(document.body.textContent).not.toContain(PRIV_HEX);
  });

  it('copies the real key without revealing it', async () => {
    // userEvent.setup() installs a working clipboard stub — spy on it.
    const user = userEvent.setup();
    const writeText = jest.spyOn(navigator.clipboard, 'writeText');
    const { container } = render(<ProfilePage />);

    const field = screen.getByTestId('secret-field-value');
    const copyButton = field.parentElement!.querySelectorAll('button')[1];
    await user.click(copyButton);

    expect(writeText).toHaveBeenCalledWith(PRIV_HEX);
    expect(container.textContent).not.toContain(PRIV_HEX);
  });

  it('offers an identity token on the Identity tab when a venue is selected', async () => {
    mockVenue = {
      venueId: 'did:key:z6MkVenueForToken',
      metadata: { name: 'Venue' },
      didDocument: () => Promise.resolve({}),
    };
    try {
      const user = userEvent.setup();
      const writeText = jest.spyOn(navigator.clipboard, 'writeText');
      render(<ProfilePage />);

      await user.click(screen.getByTestId('account-token'));
      await user.click(await screen.findByTestId('token-lifetime-3600'));

      const token = writeText.mock.calls.at(-1)![0] as string;
      const claims = JSON.parse(
        Buffer.from(
          token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'),
          'base64',
        ).toString(),
      );
      expect(claims.aud).toBe('did:key:z6MkVenueForToken');
      expect(claims.exp - claims.iat).toBe(3600);
    } finally {
      mockVenue = null;
    }
  });
});

describe('ProfilePage sign-up redirect', () => {
  afterEach(() => {
    mockAuth = mockKeyAuth;
    mockHydrated = true;
    mockAuthState = { authMap: {}, accountsMap: {}, deviceKeys: [] };
    mockReplace.mockClear();
    mockPush.mockClear();
  });

  it('does not redirect while the auth store is still hydrating (#614)', () => {
    mockAuth = null;
    mockHydrated = false;
    render(<ProfilePage />);
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('stays once hydration restores a saved key', () => {
    mockAuth = null;
    mockHydrated = false;
    const { rerender } = render(<ProfilePage />);
    mockHydrated = true;
    mockAuthState = { authMap: {}, accountsMap: {}, deviceKeys: [PRIV_HEX] };
    rerender(<ProfilePage />);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('replaces the route with sign-up when hydrated with no account', () => {
    mockAuth = null;
    render(<ProfilePage />);
    expect(mockReplace).toHaveBeenCalledWith('/signUp');
    expect(mockPush).not.toHaveBeenCalled();
  });
});
