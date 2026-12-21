import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Venue } from '@covia/covia-sdk';

jest.mock('@/hooks/use-authenticated-venue', () =>
  require('@test/use-authenticated-venue').venueMock);

import { SessionModelPicker } from '@/components/agent-explorer/SessionModelPicker';

const OPENAI = { llmOperation: 'v/ops/langchain/openai', model: 'gpt-agent' };

function makeVenue(status: Record<string, unknown> = { version: '0.13.0', venueVersion: 5 }) {
  const venue = {
    venueId: 'did:web:venue.example',
    baseUrl: 'https://venue.example',
    status: jest.fn().mockResolvedValue(status),
    workspace: {
      listFields: jest.fn().mockResolvedValue({
        keys: ['gpt-b', 'gpt-a', 'gpt-old'],
        values: { 'gpt-old': { 'model/tags': { value: ['previous'] } } },
      }),
    },
  };
  return venue as unknown as Venue & { status: jest.Mock; workspace: { listFields: jest.Mock } };
}

const FALLBACK = <span data-testid="model-badge">gpt-agent</span>;

describe('SessionModelPicker', () => {
  it('shows the fallback on a venue without session settings', async () => {
    const venue = makeVenue({ version: '0.12.0-SNAPSHOT' });
    render(
      <SessionModelPicker venue={venue} agentConfig={OPENAI} value={null} onChange={jest.fn()} fallback={FALLBACK} />,
    );
    await waitFor(() => expect(venue.status).toHaveBeenCalled());
    expect(screen.getByTestId('model-badge')).toBeInTheDocument();
    expect(screen.queryByTestId('session-model-picker')).not.toBeInTheDocument();
  });

  it('shows the fallback for an agent with no model list to offer', async () => {
    const venue = makeVenue();
    render(
      <SessionModelPicker
        venue={venue}
        agentConfig={{ llmOperation: 'v/ops/custom/llm' }}
        value={null}
        onChange={jest.fn()}
        fallback={FALLBACK}
      />,
    );
    await waitFor(() => expect(venue.status).toHaveBeenCalled());
    expect(screen.getByTestId('model-badge')).toBeInTheDocument();
    expect(screen.queryByTestId('session-model-picker')).not.toBeInTheDocument();
  });

  it("offers the provider's models and picks one for the chat", async () => {
    const user = userEvent.setup({ delay: null });
    const onChange = jest.fn();
    const venue = makeVenue();
    render(<SessionModelPicker venue={venue} agentConfig={OPENAI} value={null} onChange={onChange} />);

    const trigger = await screen.findByTestId('session-model-picker');
    expect(trigger).toHaveTextContent('gpt-agent');
    await waitFor(() => expect(venue.workspace.listFields).toHaveBeenCalledWith('v/models/openai', ['model/tags']));

    await user.click(trigger);
    expect(await screen.findByRole('option', { name: 'gpt-old' })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'gpt-a' }));
    expect(onChange).toHaveBeenCalledWith('gpt-a');
  });

  it("goes back to the agent's model", async () => {
    const user = userEvent.setup({ delay: null });
    const onChange = jest.fn();
    render(<SessionModelPicker venue={makeVenue()} agentConfig={OPENAI} value="gpt-a" onChange={onChange} />);

    const trigger = await screen.findByTestId('session-model-picker');
    expect(trigger).toHaveTextContent('gpt-a');
    await user.click(trigger);
    await user.click(await screen.findByTestId('session-model-agent'));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('still shows a model the list does not carry', async () => {
    const user = userEvent.setup({ delay: null });
    render(<SessionModelPicker venue={makeVenue()} agentConfig={OPENAI} value="gpt-retired" onChange={jest.fn()} />);

    const trigger = await screen.findByTestId('session-model-picker');
    await waitFor(() => expect(trigger).toHaveTextContent('gpt-retired'));
    await user.click(trigger);
    expect(await screen.findByRole('option', { name: 'gpt-retired' })).toBeInTheDocument();
  });
});
