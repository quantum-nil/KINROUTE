import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { verifyAccessToken } from '../common/guards/jwt-auth.guard';

@WebSocketGateway({
  cors: { origin: process.env.WEB_ORIGIN || 'http://localhost:3000', credentials: true },
  namespace: '/realtime',
})
export class RealtimeGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(RealtimeGateway.name);

  handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string | undefined) ||
        client.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');
      if (!token) {
        client.disconnect();
        return;
      }
      client.data.user = verifyAccessToken(token);
      this.logger.debug(`WS connected: ${client.data.user.email} (${client.data.user.role})`);
    } catch {
      client.disconnect();
    }
  }

  @SubscribeMessage('ride:subscribe')
  handleSubscribeRide(@ConnectedSocket() client: Socket, @MessageBody() payload: { rideId: string }) {
    if (!client.data.user || !payload?.rideId) return { ok: false };
    client.join(`ride:${payload.rideId}`);
    return { ok: true, room: `ride:${payload.rideId}` };
  }

  emitAvailabilityUpdate(rideId: string, data: Record<string, unknown>) {
    this.server?.to(`ride:${rideId}`).emit('availability:updated', {
      rideId,
      advisory: true,
      timestamp: new Date().toISOString(),
      ...data,
    });
  }

  emitDriverLocation(rideId: string, data: { lat: number; lng: number; sequence: number; recordedAt: string }) {
    this.server?.to(`ride:${rideId}`).emit('driver:location', {
      rideId,
      ...data,
    });
  }
}
