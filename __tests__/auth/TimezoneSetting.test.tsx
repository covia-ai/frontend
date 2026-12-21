import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { JobFailedError, NotFoundError, type Venue } from '@covia/covia-sdk';

jest.mock('@/lib/notify', () => require('@test/notify').notifyMock);
jest.mock('@/hooks/use-authenticated-venue', () =>
  require('@test/use-authenticated-venue').venueMock);

import { TimezoneSetting } from '@/components/TimezoneSetting';
import { notifyError, notifySuccess } from '@/lib/notify';

const DID = 'did:key:z6MkUser';

function makeVenue({
  status = { version: '0.13.0', venueVersion: 5, timezone: 'Asia/Kolkata' } as Record<string, unknown>,
  config,
  info,
}: { status?: Record<string, unknown>; config?: Record<string, unknown>; info?: jest.Mock } = {}) {
  const users = {
    info: info ?? jest.fn().mockResolvedValue({ did: DID, registered: true, config }),
    updateConfig: jest.fn().mockResolvedValue({ did: DID, config: {} }),
  };
  const venue = {
    venueId: 'did:web:venue.example',
    baseUrl: 'https://venue.example',
    status: jest.fn().mockResolvedValue(status),
    users,
  };
  return { venue: venue as unknown as Venue, users };
}

describe('TimezoneSetting', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is not offered on a venue that predates user settings', async () => {
    const { venue, users } = makeVenue({ status: { version: '0.12.0-SNAPSHOT' } });
    const { container } = render(<TimezoneSetting venue={venue} did={DID} />);
    await waitFor(() => expect(venue.status).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    expect(users.info).not.toHaveBeenCalled();
  });

  it('shows the venue zone as the fallback when the user has none, and saves a new zone', async () => {
    const user = userEvent.setup({ delay: null });
    const { venue, users } = makeVenue();
    render(<TimezoneSetting venue={venue} did={DID} />);
    expect(await screen.findByTestId('timezone-venue')).toHaveTextContent('Asia/Kolkata');
    expect(screen.queryByTestId('timezone-clear')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('timezone-input'));
    await user.paste('Europe/London');
    await user.click(screen.getByTestId('timezone-save'));
    expect(users.updateConfig).toHaveBeenCalledWith({ set: { timezone: 'Europe/London' } });
    await waitFor(() => expect(notifySuccess).toHaveBeenCalled());
  });

  it('shows the user zone and clears it back to the venue default', async () => {
    const user = userEvent.setup({ delay: null });
    const { venue, users } = makeVenue({ config: { timezone: 'Europe/Paris' } });
    render(<TimezoneSetting venue={venue} did={DID} />);
    expect(await screen.findByTestId('timezone-current')).toHaveTextContent('Europe/Paris');
    expect(screen.getByTestId('timezone-input')).toHaveValue('Europe/Paris');
    expect(screen.getByTestId('timezone-save')).toBeDisabled();

    await user.click(screen.getByTestId('timezone-clear'));
    expect(users.updateConfig).toHaveBeenCalledWith({ remove: ['timezone'] });
  });

  it('treats an unregistered user as having no setting', async () => {
    const { venue } = makeVenue({ info: jest.fn().mockRejectedValue(new NotFoundError('User not found')) });
    render(<TimezoneSetting venue={venue} did={DID} />);
    expect(await screen.findByTestId('timezone-venue')).toHaveTextContent('Asia/Kolkata');
  });

  it('reports a zone the venue refuses', async () => {
    const user = userEvent.setup({ delay: null });
    const { venue, users } = makeVenue();
    users.updateConfig.mockRejectedValueOnce(new JobFailedError({ id: '0x1', error: "'Mars/Base' is not a time zone" }));
    render(<TimezoneSetting venue={venue} did={DID} />);
    await user.click(await screen.findByTestId('timezone-input'));
    await user.paste('Mars/Base');
    await user.click(screen.getByTestId('timezone-save'));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('Unable to save your time zone', expect.anything()));
  });
});
