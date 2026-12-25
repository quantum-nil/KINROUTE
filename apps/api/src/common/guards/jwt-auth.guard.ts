import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import { AuthUser } from '../decorators/current-user.decorator';

export function verifyAccessToken(token: string): AuthUser {
  const secret = process.env.JWT_ACCESS_SECRET || 'change-me-dev-access-secret-min-32-chars!!';
  return jwt.verify(token, secret) as AuthUser;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const authHeader: string | undefined = req.headers.authorization;
    const cookieToken: string | undefined = req.cookies?.access_token;

    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : cookieToken;

    if (!token) {
      throw new UnauthorizedException('Authentication token required.');
    }

    try {
      req.user = verifyAccessToken(token);
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired access token.');
    }
  }
}
