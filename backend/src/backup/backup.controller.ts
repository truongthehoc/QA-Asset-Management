import {
  Controller,
  Get,
  Put,
  Post,
  Delete,
  Param,
  Body,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Response } from 'express';
import { BackupService, BackupScheduleType } from './backup.service';
import { JwtAuthGuard, PermissionsGuard, RequirePermissions, CurrentUser, AuthUser } from '../auth/guards';

@Controller('api/v1/backups')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions('admin.settings')
export class BackupController {
  constructor(private readonly backupService: BackupService) {}

  @Get()
  getOverview() {
    return this.backupService.getOverview();
  }

  @Put('config')
  updateConfig(
    @Body()
    body: {
      autoEnabled?: boolean;
      scheduleType?: BackupScheduleType;
      scheduleTime?: string;
      scheduleDayOfWeek?: number;
      intervalHours?: number;
    },
    @CurrentUser() user: AuthUser,
  ) {
    return this.backupService.updateConfig(body, user);
  }

  @Post('run')
  runManualBackup(@Body() body: { note?: string }, @CurrentUser() user: AuthUser) {
    return this.backupService.createBackup('MANUAL', user, body?.note);
  }

  @Get(':filename/download')
  download(@Param('filename') filename: string, @Res() res: Response) {
    const file = this.backupService.getBackupFileForDownload(filename);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return res.sendFile(file.fullPath);
  }

  @Post(':filename/restore')
  restoreStored(@Param('filename') filename: string, @CurrentUser() user: AuthUser) {
    return this.backupService.restoreFromStoredFile(filename, user);
  }

  @Post('restore-upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB max
    }),
  )
  restoreFromUpload(@UploadedFile() file: Express.Multer.File, @CurrentUser() user: AuthUser) {
    if (!file || !file.buffer) {
      throw new BadRequestException('Vui lòng chọn tệp sao lưu (.json.gz hoặc .json) để khôi phục.');
    }
    return this.backupService.restoreFromBuffer(file.buffer, file.originalname || 'uploaded-backup', user);
  }

  @Delete(':filename')
  deleteBackup(@Param('filename') filename: string, @CurrentUser() user: AuthUser) {
    return this.backupService.deleteBackup(filename, user);
  }
}
