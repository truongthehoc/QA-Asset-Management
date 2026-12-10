import {
  Module,
  Injectable,
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { memoryStorage } from 'multer';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { JwtAuthGuard, PermissionsGuard, RequirePermissions, CurrentUser, AuthUser } from '../auth/guards';

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.ms-excel',
]);
const ALLOWED_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.docx', '.xlsx', '.doc', '.xls']);

function decodeMulterFilename(raw: string): string {
  try {
    const decoded = Buffer.from(raw, 'latin1').toString('utf8');
    if (!decoded.includes('\uFFFD')) return decoded;
  } catch {
    // ignore
  }
  return raw;
}

@Injectable()
export class TransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async listAssignments() {
    return this.prisma.assetAssignment.findMany({
      include: {
        asset: {
          select: {
            id: true,
            assetCode: true,
            name: true,
            status: true,
            serialNumber: true,
            manufacturer: true,
            model: true,
            assetType: { select: { code: true, name: true } },
            location: { select: { name: true } },
          },
        },
        department: true,
        documents: {
          include: { uploadedBy: { select: { fullName: true } } },
          orderBy: { uploadedAt: 'desc' },
        },
      },
      orderBy: { handoverDate: 'desc' },
    });
  }

  async listTransfers() {
    return this.prisma.assetTransfer.findMany({
      include: {
        asset: {
          select: {
            id: true,
            assetCode: true,
            name: true,
            status: true,
            serialNumber: true,
            manufacturer: true,
            model: true,
            assetType: { select: { code: true, name: true } },
            location: { select: { name: true } },
          },
        },
        fromDepartment: true,
        toDepartment: true,
        documents: {
          include: { uploadedBy: { select: { fullName: true } } },
          orderBy: { uploadedAt: 'desc' },
        },
      },
      orderBy: { transferDate: 'desc' },
    });
  }

  async createHandover(body: any, actor: AuthUser, ip?: string) {
    const asset = await this.prisma.asset.findUnique({ where: { id: body.assetId } });
    if (!asset) throw new NotFoundException('Không tìm thấy tài sản.');

    let employee: any = null;
    if (body.employeeId) {
      employee = await this.prisma.employee.findUnique({ where: { id: body.employeeId } });
      if (!employee) throw new BadRequestException('Nhân viên được chọn không tồn tại.');
    }

    const assigneeName = (body.assigneeName || employee?.fullName || '').trim();
    const departmentId = body.departmentId || employee?.departmentId || null;
    if (!assigneeName && !departmentId) {
      throw new BadRequestException('Vui lòng chọn nhân viên hoặc phòng ban tiếp nhận.');
    }

    let resolvedLocationId = body.locationId || null;
    if (!resolvedLocationId && departmentId) {
      const dept = await this.prisma.department.findUnique({ where: { id: departmentId }, select: { locationId: true } });
      resolvedLocationId = dept?.locationId || null;
    }

    const displayAssignee = assigneeName || 'Phòng ban tiếp nhận';
    const assignmentCode = `BG-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`;
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.assetAssignment.updateMany({
        where: { assetId: asset.id, status: 'ACTIVE' },
        data: { status: 'RETURNED', returnDate: new Date() },
      });

      const rec = await tx.assetAssignment.create({
        data: {
          assetId: asset.id,
          assignmentCode,
          departmentId,
          assigneeName: displayAssignee,
          assigneeUserId: body.assigneeUserId || null,
          handoverBy: body.handoverBy !== undefined ? String(body.handoverBy).trim() : actor.fullName,
          receivedBy: body.receivedBy !== undefined ? String(body.receivedBy).trim() : displayAssignee,
          locationDetail: body.locationDetail || null,
          handoverDate: body.handoverDate ? new Date(body.handoverDate) : new Date(),
          notes: body.notes || null,
        },
        include: {
          asset: {
            select: {
              id: true,
              assetCode: true,
              name: true,
              status: true,
              serialNumber: true,
              manufacturer: true,
              model: true,
              assetType: { select: { code: true, name: true } },
              location: { select: { name: true } },
            },
          },
          department: true,
          documents: {
            include: { uploadedBy: { select: { fullName: true } } },
            orderBy: { uploadedAt: 'desc' },
          },
        },
      });

      await tx.asset.update({
        where: { id: asset.id },
        data: {
          status: 'IN_USE',
          usingDepartmentId: departmentId || asset.usingDepartmentId,
          assignedEmployeeId: employee ? employee.id : null,
          assignedUserId: body.assigneeUserId || null,
          assignedUserName: displayAssignee,
          locationId: resolvedLocationId || asset.locationId,
          locationDetail: body.locationDetail || asset.locationDetail,
          handoverDate: rec.handoverDate,
          handoverBy: rec.handoverBy,
          receivedBy: rec.receivedBy,
        },
      });
      return rec;
    });

    await this.auditService.logAsset({
      assetId: asset.id,
      action: 'HANDOVER',
      oldValue: asset.assignedUserName || 'Chưa phân bổ',
      newValue: `${displayAssignee} (${assignmentCode})`,
      reason: body.notes || 'Lập phiếu cấp phát / bàn giao tài sản',
      actorId: actor.id,
      actorName: actor.fullName,
      ipAddress: ip,
    });

    return result;
  }

  /**
   * SRS 8.4: Asset Transfer - ALWAYS records full transfer history before updating current holder/dept.
   */
  async createTransfer(body: any, actor: AuthUser, ip?: string) {
    const asset = await this.prisma.asset.findUnique({
      where: { id: body.assetId },
      include: { usingDepartment: true, location: true },
    });
    if (!asset) throw new NotFoundException('Không tìm thấy tài sản.');
    if (!body.reason || !body.reason.trim()) throw new BadRequestException('Vui lòng nhập lý do điều chuyển.');

    const isReturnToWarehouse = body.mode === 'RETURN' || (!body.employeeId && !body.toDepartmentId && !body.toUserName);
    let employee: any = null;
    if (!isReturnToWarehouse && body.employeeId) {
      employee = await this.prisma.employee.findUnique({ where: { id: body.employeeId } });
      if (!employee) throw new BadRequestException('Nhân viên được chọn không tồn tại.');
    }

    const toDepartmentId = isReturnToWarehouse ? null : (body.toDepartmentId || employee?.departmentId || null);
    const toUserName = isReturnToWarehouse ? null : ((body.toUserName || employee?.fullName || '').trim() || null);

    let resolvedToLocationId = isReturnToWarehouse ? null : (body.toLocationId || null);
    if (!isReturnToWarehouse && !resolvedToLocationId && toDepartmentId) {
      const dept = await this.prisma.department.findUnique({ where: { id: toDepartmentId }, select: { locationId: true } });
      resolvedToLocationId = dept?.locationId || null;
    }

    const transferCode = `DC-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`;
    const result = await this.prisma.$transaction(async (tx) => {
      const rec = await tx.assetTransfer.create({
        data: {
          transferCode,
          assetId: asset.id,
          fromDepartmentId: asset.usingDepartmentId,
          fromUserName: asset.assignedUserName || 'Kho / Chưa gán',
          fromLocation: asset.location?.name || asset.locationDetail || null,
          toDepartmentId,
          toUserName: toUserName || (isReturnToWarehouse ? 'Kho IT' : null),
          toLocation: body.toLocation || null,
          reason: body.reason.trim(),
          handoverBy: body.handoverBy !== undefined ? String(body.handoverBy).trim() : actor.fullName,
          receivedBy:
            body.receivedBy !== undefined
              ? String(body.receivedBy).trim()
              : toUserName || (isReturnToWarehouse ? actor.fullName : 'Đại diện phòng ban mới'),
          transferDate: body.transferDate ? new Date(body.transferDate) : new Date(),
          status: 'COMPLETED',
          notes: body.notes || null,
          createdById: actor.id,
        },
        include: {
          asset: {
            select: {
              id: true,
              assetCode: true,
              name: true,
              status: true,
              serialNumber: true,
              manufacturer: true,
              model: true,
              assetType: { select: { code: true, name: true } },
              location: { select: { name: true } },
            },
          },
          fromDepartment: true,
          toDepartment: true,
          documents: {
            include: { uploadedBy: { select: { fullName: true } } },
            orderBy: { uploadedAt: 'desc' },
          },
        },
      });

      await tx.assetAssignment.updateMany({
        where: { assetId: asset.id, status: 'ACTIVE' },
        data: { status: 'RETURNED', returnDate: new Date() },
      });

      if (!isReturnToWarehouse && (toUserName || toDepartmentId)) {
        await tx.assetAssignment.create({
          data: {
            assetId: asset.id,
            assignmentCode: `BG-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`,
            departmentId: toDepartmentId,
            assigneeName: toUserName || 'Phòng ban tiếp nhận',
            assigneeUserId: body.toUserId || null,
            handoverBy: rec.handoverBy,
            receivedBy: rec.receivedBy,
            locationDetail: body.toLocation || null,
            handoverDate: rec.transferDate,
            notes: `Theo phiếu điều chuyển ${transferCode}`,
          },
        });
      }

      await tx.asset.update({
        where: { id: asset.id },
        data: {
          status: isReturnToWarehouse ? 'UNALLOCATED' : 'IN_USE',
          usingDepartmentId: toDepartmentId,
          assignedEmployeeId: employee ? employee.id : null,
          assignedUserId: isReturnToWarehouse ? null : (body.toUserId || null),
          assignedUserName: toUserName,
          locationId: isReturnToWarehouse ? null : (resolvedToLocationId || asset.locationId),
          locationDetail: isReturnToWarehouse ? null : (body.toLocation || asset.locationDetail),
          handoverDate: rec.transferDate,
          handoverBy: rec.handoverBy,
          receivedBy: rec.receivedBy,
        },
      });

      return rec;
    });

    await this.auditService.logAsset({
      assetId: asset.id,
      action: isReturnToWarehouse ? 'RETURNED_TO_STOCK' : 'TRANSFERRED',
      oldValue: `${asset.usingDepartment?.name || 'Kho'} / ${asset.assignedUserName || 'N/A'}`,
      newValue: isReturnToWarehouse ? `Thu hồi về kho (${transferCode})` : `${toUserName || 'Phòng ban mới'} (${transferCode})`,
      reason: body.reason.trim(),
      actorId: actor.id,
      actorName: actor.fullName,
      ipAddress: ip,
    });

    return result;
  }

  private saveValidatedAttachment(file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Chưa chọn tập tin đính kèm.');
    const originalName = decodeMulterFilename(file.originalname || 'file');
    const ext = path.extname(originalName).toLowerCase();
    if (!ALLOWED_EXTS.has(ext) || !ALLOWED_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException('Định dạng file không được phép. Chỉ hỗ trợ PDF, PNG, JPG, WEBP, DOC/DOCX, XLS/XLSX.');
    }

    const uploadDir = path.resolve(process.cwd(), process.env.UPLOAD_DIR || 'storage/uploads');
    fs.mkdirSync(uploadDir, { recursive: true });
    const storedName = `${uuidv4()}${ext}`;
    const fullPath = path.join(uploadDir, storedName);
    fs.writeFileSync(fullPath, file.buffer);

    return {
      originalName,
      storedName,
      mimeType: file.mimetype,
      sizeBytes: file.size || file.buffer.length,
      storagePath: path.join('storage', 'uploads', storedName),
    };
  }

  async uploadTransferDocument(
    transferId: string,
    file: Express.Multer.File,
    notes: string,
    actor: AuthUser,
    ip?: string,
  ) {
    const transfer = await this.prisma.assetTransfer.findUnique({ where: { id: transferId } });
    if (!transfer) throw new NotFoundException('Không tìm thấy phiếu điều chuyển / thu hồi.');

    const saved = this.saveValidatedAttachment(file);
    const defaultNote = notes?.trim()
      ? `${notes.trim()} (Phiếu ${transfer.transferCode})`
      : `Đính kèm theo phiếu ${transfer.transferCode}`;

    const doc = await this.prisma.assetDocument.create({
      data: {
        assetId: transfer.assetId,
        transferId: transfer.id,
        docType: 'HANDOVER',
        originalName: saved.originalName,
        storedName: saved.storedName,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        storagePath: saved.storagePath,
        notes: defaultNote,
        uploadedById: actor.id,
      },
      include: { uploadedBy: { select: { fullName: true } } },
    });

    await this.auditService.logAsset({
      assetId: transfer.assetId,
      action: 'DOCUMENT_UPLOADED',
      newValue: `HANDOVER (${transfer.transferCode}): ${doc.originalName} (${doc.sizeBytes} bytes)`,
      actorId: actor.id,
      actorName: actor.fullName,
      ipAddress: ip,
    });

    return doc;
  }

  async uploadAssignmentDocument(
    assignmentId: string,
    file: Express.Multer.File,
    notes: string,
    actor: AuthUser,
    ip?: string,
  ) {
    const assignment = await this.prisma.assetAssignment.findUnique({ where: { id: assignmentId } });
    if (!assignment) throw new NotFoundException('Không tìm thấy phiếu cấp phát / bàn giao.');

    const saved = this.saveValidatedAttachment(file);
    const defaultNote = notes?.trim()
      ? `${notes.trim()} (Phiếu ${assignment.assignmentCode})`
      : `Đính kèm theo phiếu ${assignment.assignmentCode}`;

    const doc = await this.prisma.assetDocument.create({
      data: {
        assetId: assignment.assetId,
        assignmentId: assignment.id,
        docType: 'HANDOVER',
        originalName: saved.originalName,
        storedName: saved.storedName,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        storagePath: saved.storagePath,
        notes: defaultNote,
        uploadedById: actor.id,
      },
      include: { uploadedBy: { select: { fullName: true } } },
    });

    await this.auditService.logAsset({
      assetId: assignment.assetId,
      action: 'DOCUMENT_UPLOADED',
      newValue: `HANDOVER (${assignment.assignmentCode}): ${doc.originalName} (${doc.sizeBytes} bytes)`,
      actorId: actor.id,
      actorName: actor.fullName,
      ipAddress: ip,
    });

    return doc;
  }

  async getDocumentForDownload(docId: string) {
    const doc = await this.prisma.assetDocument.findUnique({ where: { id: docId } });
    if (!doc) throw new NotFoundException('Không tìm thấy tệp đính kèm.');
    const fullPath = path.resolve(process.cwd(), doc.storagePath);
    if (!fs.existsSync(fullPath)) throw new NotFoundException('Tệp vật lý không còn tồn tại trên máy chủ.');
    return { doc, fullPath };
  }

  async deleteDocument(docId: string, actor: AuthUser, ip?: string) {
    const doc = await this.prisma.assetDocument.findUnique({ where: { id: docId } });
    if (!doc) throw new NotFoundException('Không tìm thấy tệp đính kèm.');
    const fullPath = path.resolve(process.cwd(), doc.storagePath);
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        // ignore
      }
    }
    await this.prisma.assetDocument.delete({ where: { id: docId } });
    await this.auditService.logAsset({
      assetId: doc.assetId,
      action: 'DOCUMENT_DELETED',
      oldValue: `${doc.docType}: ${doc.originalName}`,
      actorId: actor.id,
      actorName: actor.fullName,
      ipAddress: ip,
    });
    return { deleted: true };
  }
}

@ApiTags('Transfers & Handovers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('api/v1/transfers')
export class TransfersController {
  constructor(private readonly service: TransfersService) {}

  @Get('assignments')
  @RequirePermissions('assets.read')
  listAssignments() {
    return this.service.listAssignments();
  }

  @Get()
  @RequirePermissions('assets.read')
  listTransfers() {
    return this.service.listTransfers();
  }

  @Get('documents/:docId/download')
  @RequirePermissions('assets.read')
  async downloadDocument(
    @Param('docId') docId: string,
    @Query('inline') inline: string,
    @Res() res: Response,
  ) {
    const { doc, fullPath } = await this.service.getDocumentForDownload(docId);
    const disp = inline === '1' || inline === 'true' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `${disp}; filename="${encodeURIComponent(doc.originalName)}"`);
    return res.sendFile(fullPath);
  }

  @Delete('documents/:docId')
  @RequirePermissions('transfers.manage')
  deleteDocument(@Param('docId') docId: string, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.service.deleteDocument(docId, user, req.ip);
  }

  @Post('assignments/:id/documents')
  @RequirePermissions('transfers.manage')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: (Number(process.env.MAX_UPLOAD_SIZE_MB) || 15) * 1024 * 1024 },
    }),
  )
  uploadAssignmentDoc(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { notes?: string },
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.service.uploadAssignmentDocument(id, file, body?.notes || '', user, req.ip);
  }

  @Post(':id/documents')
  @RequirePermissions('transfers.manage')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: (Number(process.env.MAX_UPLOAD_SIZE_MB) || 15) * 1024 * 1024 },
    }),
  )
  uploadTransferDoc(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { notes?: string },
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.service.uploadTransferDocument(id, file, body?.notes || '', user, req.ip);
  }

  @Post('handover')
  @RequirePermissions('transfers.manage')
  createHandover(@Body() body: any, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.service.createHandover(body, user, req.ip);
  }

  @Post()
  @RequirePermissions('transfers.manage')
  createTransfer(@Body() body: any, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.service.createTransfer(body, user, req.ip);
  }
}

@Module({
  providers: [TransfersService],
  controllers: [TransfersController],
})
export class TransfersModule {}
