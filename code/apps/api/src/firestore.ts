import type {
  Firestore,
  Transaction,
  DocumentReference,
  DocumentSnapshot,
} from 'firebase-admin/firestore';
export async function getAll<const T extends readonly DocumentReference[]>(
  store: Firestore | Transaction,
  ...refs: T
) {
  const docs = await store.getAll(...refs);
  if (docs.length !== refs.length) throw new Error('Incomplete database read');
  return docs as { [K in keyof T]: DocumentSnapshot };
}
