import { createMemoryVenueCostStore, type VenueCostStore } from './venue-cost-store.js';











function storeContract(name: string, open: () => Promise<{ store: VenueCostStore; close: () => Promise<void> }>) {
}

storeContract('memory venue cost store', async () => ({ store: createMemoryVenueCostStore(), close: async () => undefined }));


