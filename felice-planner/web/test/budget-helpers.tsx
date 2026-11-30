import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';

/** Renders a component that has links, with nothing else around it. */
export const renderWithRouter = (element: ReactElement) => render(<MemoryRouter>{element}</MemoryRouter>);
