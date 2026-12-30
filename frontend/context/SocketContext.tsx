'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAuth } from '@/lib/auth';
import type { User } from '@/lib/auth';
import { getBaseUrl } from '@/lib/utils/url';
import { useToast } from '@/hooks/useToast';

/** Portal login response ke extra fields jo `AuthContext.User` shape me nahi hain. */
type PortalSocketFields = {
    type?: string;
    clientId?: string;
    memberId?: string;
};

interface SocketContextType {
    socket: Socket | null;
    isConnected: boolean;
}

const SocketContext = createContext<SocketContextType>({
    socket: null,
    isConnected: false,
});

export const useSocket = () => useContext(SocketContext);

export const SocketProvider = ({ children }: { children: React.ReactNode }) => {
    const { user } = useAuth();
    const [socket, setSocket] = useState<Socket | null>(null);
    const [isConnected, setIsConnected] = useState(false);
    // Handshake auth token. Staff and the client portal both persist it under 'token'.
    const [token, setToken] = useState<string | null>(null);

    // localStorage is not reactive: re-read the token whenever the session user
    // changes (login/logout) or another tab changes it, so the socket effect below
    // tears down the old connection and reconnects with the fresh token.
    useEffect(() => {
        const syncToken = () => setToken(localStorage.getItem('token'));
        syncToken();
        window.addEventListener('storage', syncToken);
        window.addEventListener('portal-session-updated', syncToken);
        return () => {
            window.removeEventListener('storage', syncToken);
            window.removeEventListener('portal-session-updated', syncToken);
        };
    }, [user]);

    const playPing = () => {
        try {
            const context = new (window.AudioContext || (window as any).webkitAudioContext)();
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.type = 'sine';
            oscillator.frequency.setValueAtTime(880, context.currentTime); // A5
            gain.gain.setValueAtTime(0, context.currentTime);
            gain.gain.linearRampToValueAtTime(0.5, context.currentTime + 0.1);
            gain.gain.exponentialRampToValueAtTime(0.01, context.currentTime + 0.5);
            oscillator.start(context.currentTime);
            oscillator.stop(context.currentTime + 0.5);
        } catch (e) {
            console.warn('Audio play failed', e);
        }
    };

    const toast = useToast();

    useEffect(() => {
        if (!user || !token) return;

        const socketUrl = getBaseUrl();
        console.log(`[Socket] Connecting to: ${socketUrl}`);

        const newSocket = io(socketUrl, {
            reconnectionAttempts: 5,
            reconnectionDelay: 1000,
            autoConnect: true,
            transports: ['polling', 'websocket'],
            path: '/socket.io/',
            // Backend verifies this token on the handshake and authorizes room joins.
            auth: { token },
        });

        newSocket.on('connect', () => {
            console.log('Socket connected');
            setIsConnected(true);

            // Portal actor: main client ya client team member (login response fields).
            const portalUser = user as User & PortalSocketFields;
            const isPortalActor =
                portalUser.type === 'client' ||
                portalUser.type === 'client_member' ||
                (typeof window !== 'undefined' && localStorage.getItem('portalType') === 'client');

            // Join rooms
            newSocket.emit('join-user', user.id);
            if (!isPortalActor && user.companyId) {
                newSocket.emit('join-company', user.companyId);
            }

            // Portal notifications recipient-type specific rooms me aati hain
            // (backend `client:{id}` / `client_member:{id}`, self-only joins).
            if (isPortalActor) {
                if (portalUser.type === 'client_member') {
                    const mId = portalUser.memberId || portalUser.id;
                    if (mId) {
                        newSocket.emit('join-client-member', mId);
                    }
                } else {
                    const cId = portalUser.clientId || portalUser.id;
                    if (cId) {
                        newSocket.emit('join-client', cId);
                    }
                }
            }
        });

        newSocket.on('disconnect', () => {
            console.log('Socket disconnected');
            setIsConnected(false);
        });

        newSocket.on('notification', (notification: any) => {
            console.log('New notification received:', notification);
            // Portal ke toasts PortalNotificationCenter khud dikhata hai
            // (staff provider se alag) — warna portal user ko duplicate toast milta.
            const portalUser = user as User & PortalSocketFields;
            if (
                portalUser.type === 'client' ||
                portalUser.type === 'client_member' ||
                (typeof window !== 'undefined' && localStorage.getItem('portalType') === 'client')
            ) {
                playPing();
                return;
            }
            playPing();
            toast.notification(`${notification.title}: ${notification.message}`);
        });

        setSocket(newSocket);

        return () => {
            newSocket.disconnect();
        };
    }, [user, token]);

    return (
        <SocketContext.Provider value={{ socket, isConnected }}>
            {children}
        </SocketContext.Provider>
    );
};
