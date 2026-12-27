import React from 'react';
import { Provider } from 'react-redux';
import { combineReducers, createStore } from 'redux';
import { MenuItem } from '@mui/material';
import { fireEvent, render, screen } from '@testing-library/react';
import { CondaSelectionDialog } from '../components/common/CondaSelectionDialog';
import { Spinner } from '../components/common/Spinner';
import general, { GENERAL_DEFAULT_STATE } from '../redux/reducers/general';
import { appStates } from '../../nodeConstants';

const LOADING = 'Loading conda environments…';

const openDialog = (getCondaEnvs) => {
    window.interfaces = { PsyneulinkHandler: { getCondaEnv: () => '', getCondaEnvs } };
    const store = createStore(() => ({ general: { spinnerEnabled: false, condaEnvSelection: true } }));
    const getMenuItems = (options) => options.map((env) => <MenuItem key={env} value={env}>{env}</MenuItem>);
    render(<Provider store={store}><CondaSelectionDialog getMenuItems={getMenuItems} /></Provider>);
};

afterEach(() => {
    delete window.interfaces;
    delete window.api;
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

test('says PsyNeuLink is starting again after another environment is chosen', async () => {
    window.interfaces = { PsyneulinkHandler: {
        getCondaEnv: () => '', getCondaEnvs: () => Promise.resolve(['pnl']), setCondaEnv: () => {},
    } };
    window.api = { send: jest.fn() };
    // The app as it is once started: the backend is up and the dialog has been opened.
    const store = createStore(combineReducers({ general }), { general: {
        ...GENERAL_DEFAULT_STATE, serverStatus: appStates.SERVER_STARTED, spinnerEnabled: false, condaEnvSelection: true,
    } });
    const getMenuItems = (options) => options.map((env) => <MenuItem key={env} value={env}>{env}</MenuItem>);
    render(<Provider store={store}><CondaSelectionDialog getMenuItems={getMenuItems} /><Spinner /></Provider>);
    await screen.findByText('Conda environment');
    fireEvent.mouseDown(screen.getByRole('button', { name: /conda environment/i, expanded: false }));
    fireEvent.click(screen.getByRole('option', { name: 'pnl' }));
    fireEvent.click(screen.getByText('Save conda environment'));
    expect(window.api.send).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Starting PsyNeuLink…')).toBeInTheDocument();
});
