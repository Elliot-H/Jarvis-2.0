import pickle, numpy as np
src = open('research_live15.py').read().split("preds = []")[0]; exec(src)
for pk, out in (('research_live15.pkl','research_live15_31.pkl'),('research_live15b.pkl','research_live15b_31.pkl')):
    cand, _ = pickle.load(open(pk,'rb'))
    p0 = pos.reindex(pd.MultiIndex.from_frame(cand[['d', 's']])).values
    paths = np.full((len(cand), 31, 4), np.nan, dtype=np.float32)
    for k in range(1, 32):
        idx = p0 + k; ok = (idx < len(F)); idx2 = np.where(ok, idx, 0).astype(int); same = ok & (S[idx2] == cand.s.values)
        for j, A in enumerate([O, Hh, Lw, C]): paths[:, k - 1, j] = np.where(same, A[idx2], np.nan)
    pickle.dump((cand, paths), open(out,'wb')); print(out, paths.shape, flush=True)
