import psyneulink as pnl

# A composition (inner) inside another (outer): stim -> inner(hidden_in -> hidden_out) -> response
stim = pnl.ProcessingMechanism(name='stim')
hidden_in = pnl.ProcessingMechanism(name='hidden_in')
hidden_out = pnl.ProcessingMechanism(name='hidden_out', function=pnl.Linear(slope=2))
response = pnl.ProcessingMechanism(name='response')

inner = pnl.Composition(name='inner', pathways=[hidden_in, hidden_out])
outer = pnl.Composition(name='outer', pathways=[stim, inner, response])
