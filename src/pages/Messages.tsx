/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, query, limit } from 'firebase/firestore';
import { db } from '@/src/firebase';
import { useAuth } from '@/src/hooks/useAuth';
import { ConsultantProfile, InternalMessage, UserProfile } from '@/src/types';
import { markAsRead, sendMessage, subscribeToUserMessages } from '@/src/services/messageService';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/Card';
import { Button } from '@/src/components/ui/Button';
import { Input } from '@/src/components/ui/Input';
import {
  Search,
  Send,
  User,
  CheckCheck,
  Check,
  MessageSquare,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';

interface ContactItem {
  uid: string;
  name: string;
  subtitle: string;
  roleLabel: string;
}

function formatMessageTime(ts: any): string {
  if (!ts) return 'Agora';
  try {
    const date = typeof ts?.toDate === 'function' ? ts.toDate() : new Date(ts);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('pt-AO', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function Messages() {
  const { user, profile, isStaff } = useAuth();
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [allMessages, setAllMessages] = useState<InternalMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(true);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [activeContactUid, setActiveContactUid] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Load real contacts from Firestore (staff see all users, clients see active consultants)
  useEffect(() => {
    if (!user?.uid) return;
    setLoadingContacts(true);

    if (isStaff) {
      const unsub = onSnapshot(
        query(collection(db, 'users'), limit(150)),
        (snap) => {
          const list: ContactItem[] = snap.docs
            .map((d) => ({ ...(d.data() as UserProfile), uid: d.id }))
            .filter((u) => u.uid !== user.uid && u.active !== false)
            .map((u) => ({
              uid: u.uid,
              name: u.displayName || u.username || u.email || 'Utilizador',
              subtitle: u.email || '',
              roleLabel:
                u.role === 'admin'
                  ? 'Administrador'
                  : u.role === 'employee'
                  ? 'Consultor / Operador'
                  : 'Cliente',
            }));
          setContacts(list);
          setLoadingContacts(false);
        },
        () => {
          setSyncError('Não foi possível sincronizar a lista de contactos.');
          setLoadingContacts(false);
        }
      );
      return () => unsub();
    } else {
      const unsub = onSnapshot(
        collection(db, 'consultants'),
        (snap) => {
          const list: ContactItem[] = snap.docs
            .map((d) => ({ ...(d.data() as ConsultantProfile), uid: d.id }))
            .filter((c) => c.uid !== user.uid && c.active !== false)
            .map((c) => ({
              uid: c.uid,
              name: c.displayName || 'Consultor',
              subtitle: c.specialty || 'Consultor de Vistos & Viagens',
              roleLabel: c.role === 'admin' ? 'Direção' : 'Consultor',
            }));
          setContacts(list);
          setLoadingContacts(false);
        },
        () => {
          setSyncError('Não foi possível carregar os consultores disponíveis.');
          setLoadingContacts(false);
        }
      );
      return () => unsub();
    }
  }, [user?.uid, isStaff]);

  // Subscribe to all messages where the authenticated user participates
  useEffect(() => {
    if (!user?.uid) return;
    setLoadingMessages(true);
    const unsub = subscribeToUserMessages(
      user.uid,
      (msgs) => {
        setAllMessages(msgs);
        setLoadingMessages(false);
        setSyncError(null);
      },
      () => {
        setSyncError('Erro na sincronização em tempo real das mensagens.');
        setLoadingMessages(false);
      }
    );
    return () => unsub();
  }, [user?.uid]);

  // Select first contact automatically once loaded
  useEffect(() => {
    if (!activeContactUid && contacts.length > 0) {
      setActiveContactUid(contacts[0].uid);
    }
  }, [contacts, activeContactUid]);

  const enrichedContacts = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return contacts
      .map((c) => {
        const convo = allMessages.filter(
          (m) =>
            (m.senderUid === user?.uid && m.receiverUid === c.uid) ||
            (m.senderUid === c.uid && m.receiverUid === user?.uid)
        );
        const lastMessage = convo[convo.length - 1];
        const unread = convo.filter((m) => m.senderUid === c.uid && !m.read).length;
        return {
          ...c,
          lastText: lastMessage?.content || c.subtitle,
          lastTime: lastMessage ? formatMessageTime(lastMessage.timestamp) : '',
          unread,
        };
      })
      .filter(
        (c) =>
          !term ||
          c.name.toLowerCase().includes(term) ||
          c.roleLabel.toLowerCase().includes(term) ||
          c.subtitle.toLowerCase().includes(term)
      );
  }, [contacts, allMessages, searchTerm, user?.uid]);

  const activeContact = useMemo(
    () => contacts.find((c) => c.uid === activeContactUid) || null,
    [contacts, activeContactUid]
  );

  const activeConversation = useMemo(() => {
    if (!user?.uid || !activeContactUid) return [];
    return allMessages.filter(
      (m) =>
        (m.senderUid === user.uid && m.receiverUid === activeContactUid) ||
        (m.senderUid === activeContactUid && m.receiverUid === user.uid)
    );
  }, [allMessages, user?.uid, activeContactUid]);

  // Mark incoming messages in active conversation as read
  useEffect(() => {
    if (!user?.uid || !activeContactUid) return;
    const unreadIncoming = activeConversation.filter(
      (m) => m.senderUid === activeContactUid && m.receiverUid === user.uid && !m.read
    );
    unreadIncoming.forEach((m) => {
      markAsRead(m.id).catch(() => {});
    });
  }, [activeConversation, activeContactUid, user?.uid]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConversation.length, activeContactUid]);

  const handleSend = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!user?.uid || !activeContactUid || sending) return;
    const trimmed = messageText.trim();
    if (!trimmed) return;

    setSending(true);
    setSendError(null);
    try {
      await sendMessage(user.uid, activeContactUid, trimmed);
      setMessageText('');
    } catch (err: any) {
      setSendError(err?.message || 'Não foi possível enviar a mensagem. Tente novamente.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="h-[calc(100vh-130px)] flex flex-col md:flex-row gap-6 animate-in fade-in duration-300">
      <Card className="w-full md:w-80 flex flex-col shadow-sm border-gray-200 overflow-hidden bg-white rounded-2xl shrink-0">
        <CardHeader className="p-4 border-b border-gray-100">
          <div className="flex items-center justify-between mb-3">
            <CardTitle className="text-xl font-bold text-gray-900 font-display">Conversas</CardTitle>
            <span className="text-[11px] font-bold text-teal bg-teal-light px-2.5 py-0.5 rounded-md">
              {contacts.length} contacto(s)
            </span>
          </div>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <Input
              placeholder="Pesquisar utilizador..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 h-9 bg-gray-50 border-gray-200 text-sm"
            />
          </div>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto p-0">
          {loadingContacts ? (
            <div className="p-8 flex flex-col items-center justify-center text-gray-400 gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-teal" />
              <span className="text-xs font-medium">A sincronizar contactos...</span>
            </div>
          ) : enrichedContacts.length === 0 ? (
            <div className="p-8 text-center text-xs text-gray-500">
              Nenhum contacto disponível de momento.
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {enrichedContacts.map((chat) => (
                <button
                  key={chat.uid}
                  type="button"
                  onClick={() => setActiveContactUid(chat.uid)}
                  className={cn(
                    'w-full flex items-center gap-3 p-4 transition-colors text-left',
                    activeContactUid === chat.uid ? 'bg-teal-light/40' : 'hover:bg-gray-50'
                  )}
                >
                  <div className="w-11 h-11 rounded-full bg-teal-light flex items-center justify-center border border-teal/20 shrink-0">
                    <User className="w-5 h-5 text-teal" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start gap-2 mb-0.5">
                      <h4 className="text-sm font-bold text-gray-900 truncate">{chat.name}</h4>
                      {chat.lastTime && (
                        <span className="text-[10px] text-gray-400 font-medium shrink-0">
                          {chat.lastTime}
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-teal mb-0.5">
                      {chat.roleLabel}
                    </p>
                    <div className="flex justify-between items-center gap-2">
                      <p className="text-xs text-gray-500 truncate">{chat.lastText}</p>
                      {chat.unread > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 bg-teal text-white text-[10px] font-bold rounded-full flex items-center justify-center shadow-sm">
                          {chat.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="flex-1 flex flex-col shadow-sm border-gray-200 overflow-hidden bg-white rounded-2xl">
        {activeContact ? (
          <>
            <CardHeader className="p-4 border-b border-gray-100 flex flex-row items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-teal-light flex items-center justify-center border border-teal/20">
                  <User className="w-5 h-5 text-teal" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-gray-900">{activeContact.name}</h4>
                  <p className="text-[11px] text-teal font-semibold">{activeContact.roleLabel}</p>
                </div>
              </div>
              {profile?.displayName && (
                <span className="text-xs text-gray-400 hidden sm:inline">
                  Sessão: {profile.displayName}
                </span>
              )}
            </CardHeader>

            {syncError && (
              <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-amber-800 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{syncError}</span>
              </div>
            )}

            <CardContent className="flex-1 overflow-y-auto p-6 bg-gray-50/50 space-y-4">
              {loadingMessages ? (
                <div className="h-full flex items-center justify-center text-gray-400 gap-2">
                  <Loader2 className="w-5 h-5 animate-spin text-teal" />
                  <span className="text-xs font-medium">A carregar histórico...</span>
                </div>
              ) : activeConversation.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-gray-400 space-y-2 py-12">
                  <MessageSquare className="w-8 h-8 text-teal/50" />
                  <p className="text-sm font-semibold text-gray-600">Sem mensagens nesta conversa</p>
                  <p className="text-xs text-gray-400 max-w-xs">
                    Envie uma mensagem para iniciar o atendimento em tempo real com {activeContact.name}.
                  </p>
                </div>
              ) : (
                activeConversation.map((msg) => {
                  const isMine = msg.senderUid === user?.uid;
                  return (
                    <div
                      key={msg.id}
                      className={cn(
                        'flex flex-col max-w-[78%]',
                        isMine ? 'ml-auto items-end' : 'items-start'
                      )}
                    >
                      <div
                        className={cn(
                          'px-4 py-3 rounded-2xl shadow-sm text-sm leading-relaxed whitespace-pre-wrap break-words',
                          isMine
                            ? 'bg-teal text-white rounded-tr-none'
                            : 'bg-white text-gray-800 rounded-tl-none border border-gray-100'
                        )}
                      >
                        {msg.content}
                      </div>
                      <div className="flex items-center gap-1 mt-1 px-1">
                        <span className="text-[10px] text-gray-400 font-medium">
                          {formatMessageTime(msg.timestamp)}
                        </span>
                        {isMine &&
                          (msg.read ? (
                            <CheckCheck className="w-3.5 h-3.5 text-teal" />
                          ) : (
                            <Check className="w-3.5 h-3.5 text-gray-400" />
                          ))}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </CardContent>

            <form onSubmit={handleSend} className="p-4 border-t border-gray-100 bg-white space-y-2">
              {sendError && (
                <p className="text-xs text-red-600 font-medium">{sendError}</p>
              )}
              <div className="flex items-center gap-3">
                <div className="flex-1 relative">
                  <Input
                    placeholder={`Escreva uma mensagem para ${activeContact.name}...`}
                    className="pr-12 h-11 bg-gray-50 border-gray-200 focus-visible:ring-teal"
                    value={messageText}
                    maxLength={2000}
                    onChange={(e) => setMessageText(e.target.value)}
                  />
                  <Button
                    type="submit"
                    size="icon"
                    disabled={!messageText.trim() || sending}
                    className={cn(
                      'absolute right-1 top-1 h-9 w-9 transition-all duration-200',
                      messageText.trim() ? 'bg-teal hover:bg-teal-dark text-white' : 'bg-gray-200 text-gray-400'
                    )}
                  >
                    {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  </Button>
                </div>
              </div>
            </form>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-gray-400 space-y-2">
            <MessageSquare className="w-10 h-10 text-teal/40" />
            <p className="text-sm font-bold text-gray-700">Mensagens Internas</p>
            <p className="text-xs text-gray-500 max-w-sm">
              Selecione um contacto na lista ao lado para comunicar em tempo real.
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}
