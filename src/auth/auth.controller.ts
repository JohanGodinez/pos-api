import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { AuthenticationGuard, CurrentUser, Public } from '@nestjs/authentication';
import { loginSchema, type LoginBody } from './auth.schema.js';
import { AuthService, type LoginResult } from './auth.service.js';
import type { AuthUser } from './auth.types.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body({ schema: loginSchema }) body: LoginBody): Promise<LoginResult> {
    return this.auth.login(body.email, body.password);
  }

  @UseGuards(AuthenticationGuard)
  @Get('me')
  me(@CurrentUser() user: AuthUser): AuthUser {
    return {
      id: user.id,
      email: user.email,
      roles: user.roles,
      permissions: user.permissions,
    };
  }
}
