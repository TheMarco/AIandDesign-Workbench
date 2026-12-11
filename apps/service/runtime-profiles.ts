import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {Fault, type Store} from '../../packages/storage';
import type {Inventory} from '../../packages/adapters/inventory';
import {
  RuntimeProfileInputSchema,
  deleteRuntimeProfile,
  exportRuntimeProfiles,
  importRuntimeProfiles,
  listKnownBuilds,
  listRuntimeProfiles,
  resolveRuntimeProfile,
  saveRuntimeProfile,
  selectRuntimeProfile,
  selectionFor,
} from '../../packages/adapters/runtime-profiles';

type Deps = {store: Store; inv: Pick<Inventory, 'refreshAfterChange'> & Partial<Pick<Inventory,'models'>>};

export function runtimeProfileRoutes(app: FastifyInstance, jobs: Deps): void {
  const {store, inv} = jobs;
  const base = '/api/v1/runtime-profiles';

  function proposed(modelId:string){
    const model=inv.models?.find(m=>m.id===modelId&&m.runtime==='llama.cpp');
    return model?.launchProfile?{...model.launchProfile,context:model.context}:resolveRuntimeProfile(store,modelId);
  }
  app.get(base, () => ({
    profiles: listRuntimeProfiles(store),
    selection: store.setting<Record<string, string>>('runtime-profile-selection', {}),
    builds: listKnownBuilds(store),
  }));

  app.get(base + '/builds', () => ({builds: listKnownBuilds(store)}));

  app.get(base + '/resolve', (r) => {
    const {modelId} = z.object({modelId: z.string().min(1).max(512)}).parse(r.query);
    const selected = selectionFor(store, modelId);
    const model=inv.models?.find(m=>m.id===modelId);
    const probed=!!model&&!!store.db.prepare('SELECT 1 FROM evaluations WHERE model=? AND fingerprint=? AND matched=1 LIMIT 1').get(modelId,model.fingerprint);
    return {selected, proposed: {...proposed(modelId),probed}};
  });

  app.post(base, async (r) => {
    const saved = saveRuntimeProfile(store, RuntimeProfileInputSchema.parse(r.body));
    await inv.refreshAfterChange();
    return saved;
  });

  app.delete(base + '/:id', async (r) => {
    const id = String((r.params as Record<string, unknown>).id ?? '');
    if (!id) throw new Fault('PROFILE_MISSING', 'Unknown runtime profile.', 404);
    if (!deleteRuntimeProfile(store, id)) throw new Fault('PROFILE_MISSING', 'Unknown runtime profile.', 404);
    await inv.refreshAfterChange();
    return {deleted: true};
  });

  app.post(base + '/select', async (r) => {
    const {modelId, profileId} = z.object({
      modelId: z.string().min(1).max(512),
      profileId: z.string().min(1).max(128).nullable(),
    }).strict().parse(r.body);
    selectRuntimeProfile(store, modelId, profileId);
    await inv.refreshAfterChange();
    return {modelId, selected: selectionFor(store, modelId), proposed: proposed(modelId)};
  });

  app.post(base + '/revert', async (r) => {
    const {modelId} = z.object({modelId: z.string().min(1).max(512)}).strict().parse(r.body);
    selectRuntimeProfile(store, modelId, null);
    await inv.refreshAfterChange();
    return {modelId, selected: null, proposed: proposed(modelId)};
  });

  app.get(base + '/export', () => exportRuntimeProfiles(store));

  app.post(base + '/import', async (r) => {
    const result = importRuntimeProfiles(store, r.body);
    await inv.refreshAfterChange();
    return result;
  });
}
