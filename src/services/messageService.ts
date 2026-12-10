/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  collection,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  limit,
  updateDoc,
  doc,
  setDoc,
} from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '@/src/firebase';
import { InternalMessage } from '@/src/types';

const MESSAGES_COLLECTION = 'messages';

function toMillis(ts: any): number {
  if (!ts) return Date.now();
  if (typeof ts?.toMillis === 'function') return ts.toMillis();
  if (typeof ts?.toDate === 'function') return ts.toDate().getTime();
  const parsed = new Date(ts).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Subscribes in real-time to all sent and received messages involving the authenticated user.
 * Uses strict participant-scoped queries (`senderUid == uid` and `receiverUid == uid`)
 * so Firestore security rules can enforce message privacy.
 */
export function subscribeToUserMessages(
  uid: string,
  callback: (messages: InternalMessage[]) => void,
  onError?: (err: Error) => void
) {
  let sentMap = new Map<string, InternalMessage>();
  let receivedMap = new Map<string, InternalMessage>();

  const emitMerged = () => {
    const combined = new Map<string, InternalMessage>();
    sentMap.forEach((m, id) => combined.set(id, m));
    receivedMap.forEach((m, id) => combined.set(id, m));

    const sorted = Array.from(combined.values()).sort(
      (a, b) => toMillis(a.timestamp) - toMillis(b.timestamp)
    );
    callback(sorted);
  };

  const sentQ = query(
    collection(db, MESSAGES_COLLECTION),
    where('senderUid', '==', uid),
    limit(200)
  );

  const receivedQ = query(
    collection(db, MESSAGES_COLLECTION),
    where('receiverUid', '==', uid),
    limit(200)
  );

  const unsubSent = onSnapshot(
    sentQ,
    (snapshot) => {
      sentMap = new Map();
      snapshot.docs.forEach((d) => {
        sentMap.set(d.id, { ...(d.data() as InternalMessage), id: d.id });
      });
      emitMerged();
    },
    (error) => {
      onError?.(error);
      handleFirestoreError(error, OperationType.GET, MESSAGES_COLLECTION);
    }
  );

  const unsubReceived = onSnapshot(
    receivedQ,
    (snapshot) => {
      receivedMap = new Map();
      snapshot.docs.forEach((d) => {
        receivedMap.set(d.id, { ...(d.data() as InternalMessage), id: d.id });
      });
      emitMerged();
    },
    (error) => {
      onError?.(error);
      handleFirestoreError(error, OperationType.GET, MESSAGES_COLLECTION);
    }
  );

  return () => {
    unsubSent();
    unsubReceived();
  };
}

export function subscribeToMessages(
  uid: string,
  otherUid: string,
  callback: (messages: InternalMessage[]) => void,
  onError?: (err: Error) => void
) {
  return subscribeToUserMessages(
    uid,
    (allMessages) => {
      const conversation = allMessages.filter(
        (m) =>
          (m.senderUid === uid && m.receiverUid === otherUid) ||
          (m.senderUid === otherUid && m.receiverUid === uid)
      );
      callback(conversation);
    },
    onError
  );
}

export async function sendMessage(senderUid: string, receiverUid: string, content: string) {
  const cleanContent = content.trim();
  if (!cleanContent) {
    throw new Error('A mensagem não pode estar vazia.');
  }
  if (cleanContent.length > 2000) {
    throw new Error('A mensagem excede o limite de 2000 caracteres.');
  }

  try {
    const docRef = doc(collection(db, MESSAGES_COLLECTION));
    await setDoc(docRef, {
      id: docRef.id,
      senderUid,
      receiverUid,
      content: cleanContent,
      timestamp: serverTimestamp(),
      read: false,
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, MESSAGES_COLLECTION);
    throw error;
  }
}

export async function markAsRead(messageId: string) {
  const docRef = doc(db, MESSAGES_COLLECTION, messageId);
  try {
    await updateDoc(docRef, {
      read: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${MESSAGES_COLLECTION}/${messageId}`);
  }
}
