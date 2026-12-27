import React from 'react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';
import { MenuItem } from '@mui/material';
import { fireEvent, render, screen } from '@testing-library/react';
import { CondaSelectionDialog } from '../components/common/CondaSelectionDialog';

const LOADING = 'Loading conda environments…';

const openDialog = (getCondaEnvs) => {
    window.interfaces = { PsyneulinkHandler: { getCondaEnv: () => '', getCondaEnvs } };
    const store = createStore(() => ({ general: { spinnerEnabled: false, condaEnvSelection: true } }));
    const getMenuItems = (options) => options.map((env) => <MenuItem key={env} value={env}>{env}</MenuItem>);
    render(<Provider store={store}><CondaSelectionDialog getMenuItems={getMenuItems} /></Provider>);
};

afterEach(() => {
    delete window.interfaces;
    jest.restoreAllMocks();
});

test('lists the conda environments once they are loaded', async () => {
    openDialog(() => Promise.resolve(['base', 'pnl']));
    expect(screen.getByText(LOADING)).toBeInTheDocument();
    expect(await screen.findByText('Conda environment')).toBeInTheDocument();
    expect(screen.queryByText(LOADING)).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('button', { name: /conda environment/i, expanded: false }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['base', 'pnl']);
});

test('stops saying it is loading when the environments cannot be listed', async () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('conda failed');
    openDialog(() => Promise.reject(failure));
    expect(screen.getByText(LOADING)).toBeInTheDocument();
    expect(await screen.findByText('Conda environment')).toBeInTheDocument();
    expect(screen.queryByText(LOADING)).not.toBeInTheDocument();
    expect(logged).toHaveBeenCalledWith(expect.any(String), failure);
});
