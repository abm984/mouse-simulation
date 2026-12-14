"""Load Allen Brain Observatory (Visual Coding) responses with the AllenSDK.

Needs `pip install allensdk` and ~GBs of downloads (cached under ./allen_cache).
Example:
    cache = get_cache()
    ds = static_gratings_tuning(cache, area="VISp", cre_line="Cux2-CreERT2")
"""
from pathlib import Path

import numpy as np


def get_cache(manifest="allen_cache/manifest.json"):
    from allensdk.core.brain_observatory_cache import BrainObservatoryCache
    Path(manifest).parent.mkdir(parents=True, exist_ok=True)
    return BrainObservatoryCache(manifest_file=manifest)


def static_gratings_tuning(cache, area="VISp", cre_line=None, n_sessions=1):
    """Mean dF/F per cell for each static-grating orientation (averaged over SF and phase).

    Returns {"orientations": array, "tuning": (cells, orientations) array}.
    """
    from allensdk.brain_observatory.static_gratings import StaticGratings
    from allensdk.brain_observatory.stimulus_info import STATIC_GRATINGS
    cre = [cre_line] if cre_line else None
    exps = cache.get_ophys_experiments(targeted_structures=[area], cre_lines=cre, stimuli=[STATIC_GRATINGS])
    tunings = []
    for exp in exps[:n_sessions]:
        data = cache.get_ophys_experiment_data(exp["id"])
        sg = StaticGratings(data_set=data)
        # sg.response: (orientation, SF, phase, cell, [mean, sem, n]) – average over SF/phase
        resp = np.nanmean(sg.response[1:, 1:, :, :, 0], axis=(1, 2))   # skip blank-sweep index 0
        tunings.append(resp.T)
    return {"orientations": np.asarray(sg.orivals[1:]) if hasattr(sg, "orivals") else None,
            "tuning": np.concatenate(tunings, axis=0)}
