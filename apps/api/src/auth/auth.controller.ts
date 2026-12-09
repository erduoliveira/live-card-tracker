import { Body, Controller, Headers, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthService } from './auth.service';
import { AuthGuard, CurrentUser } from './auth.guard';

export class GoogleSignInDto {
  @IsString()
  @MinLength(1)
  idToken!: string;

  /** Device timezone. Without it, "Today" would use the server's day. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}

export class RefreshDto {
  @IsString()
  @MinLength(1)
  refreshToken!: string;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('google')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Exchange a Google ID token for a session',
    description:
      'The app gets the ID token from Google Sign-In and sends it here. ' +
      'Returns a short-lived access token and a refresh token.',
  })
  async google(
    @Body() body: GoogleSignInDto,
    @Headers('user-agent') userAgent: string | undefined,
  ) {
    return this.auth.signInWithGoogle(body.idToken, {
      userAgent: userAgent ?? null,
      timezone: body.timezone ?? null,
    });
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Get a new access token',
    description:
      'Every refresh rotates: the token sent here stops working and a new one ' +
      'is returned. Reusing a spent token ends every session for that user.',
  })
  async refresh(@Body() body: RefreshDto, @Headers('user-agent') userAgent: string | undefined) {
    return this.auth.refresh(body.refreshToken, userAgent ?? null);
  }

  @Post('sign-out')
  @HttpCode(204)
  @ApiOperation({ summary: 'End this session' })
  async signOut(@Body() body: RefreshDto): Promise<void> {
    await this.auth.signOut(body.refreshToken);
  }

  @Post('sign-out-everywhere')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'End every session on every device' })
  async signOutEverywhere(@CurrentUser() userId: string): Promise<void> {
    await this.auth.signOutEverywhere(userId);
  }
}
