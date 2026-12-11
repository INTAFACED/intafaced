import type { RoomDef, RoomTable } from '../rooms-model';
import { catalogCopy } from './copy';
import { ProductImportRoom } from './ProductImport';
import { ProductNewRoom } from './Products';
import { ProductsRoom } from './ProductList';
import { StoresRoom } from './Stores';

const t = catalogCopy.t;

const products: RoomDef = {
  header: (route) =>
    route.room === 'products'
      ? { title: t('productsTitle'), purpose: t('productsPurpose') }
      : { title: t('productTitle'), purpose: t('productPurpose') },
  here: '/pay/products',
  ownTitle: true,
  render: (route, { portal }) => <ProductsRoom portal={portal} productId={route.param} />,
};

const productForms: RoomDef = {
  header: (route) =>
    route.room === 'product-new'
      ? { title: t('newTitle'), purpose: t('newPurpose') }
      : { title: t('importTitle'), purpose: t('importPurpose') },
  here: '/pay/products',
  ownTitle: true,
  render: (route, { portal }) =>
    route.room === 'product-import' ? <ProductImportRoom portal={portal} /> : <ProductNewRoom portal={portal} />,
};

const stores: RoomDef = {
  header: () => ({ title: t('storesTitle'), purpose: t('storesPurpose') }),
  here: '/pay/settings/stores',
  ownTitle: true,
  render: (_route, { portal }) => <StoresRoom portal={portal} />,
};

export const catalogRooms: RoomTable = {
  'settings-stores': stores,
  products,
  'product-new': productForms,
  'product-import': productForms,
  product: products,
};
