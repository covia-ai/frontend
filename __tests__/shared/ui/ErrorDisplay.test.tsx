import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ErrorDisplay } from '@/components/ErrorDisplay';

describe('ErrorDisplay', () => {
  it('without a code, guesses a summary from the text as before', async () => {
    const user = userEvent.setup({ delay: null });
    render(<ErrorDisplay error="Request timed out after 30s" />);
    expect(screen.getByText('The operation timed out')).toBeInTheDocument();
    expect(screen.queryByTestId('error-hint')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('error-detail-toggle'));
    expect(screen.getByTestId('error-detail-text')).toHaveTextContent('Request timed out after 30s');
    expect(screen.queryByTestId('error-code')).not.toBeInTheDocument();
  });

  it('names a known code, gives its hint, and shows the code and info in details', async () => {
    const user = userEvent.setup({ delay: null });
    render(
      <ErrorDisplay
        error="Provider refused: content policy"
        errorCode="model:declined"
        info={{ provider: 'openai', model: 'gpt-x', category: 'safety', extra: { n: 1 } }}
      />,
    );
    expect(screen.getByText(/declined this message/i)).toBeInTheDocument();
    expect(screen.getByTestId('error-hint')).toHaveTextContent('openai (gpt-x)');
    await user.click(screen.getByTestId('error-detail-toggle'));
    expect(screen.getByTestId('error-code')).toHaveTextContent('model:declined');
    const info = screen.getByTestId('error-info');
    expect(info).toHaveTextContent('provider');
    expect(info).toHaveTextContent('safety');
    expect(info).toHaveTextContent('{"n":1}');
  });

  it('keeps the guessed summary for an unknown code but still shows the code', async () => {
    const user = userEvent.setup({ delay: null });
    render(<ErrorDisplay error="Internal server error" errorCode="custom:thing" />);
    expect(screen.getByText('Server error')).toBeInTheDocument();
    await user.click(screen.getByTestId('error-detail-toggle'));
    expect(screen.getByTestId('error-code')).toHaveTextContent('custom:thing');
  });
});
