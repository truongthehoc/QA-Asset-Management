import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    await this.$connect();
    await this.ensureTransferAttachmentColumns();
  }

  private async ensureTransferAttachmentColumns() {
    try {
      const checkTransferCol: any[] = await this.$queryRawUnsafe(
        `SHOW COLUMNS FROM \`AssetDocument\` LIKE 'transferId'`,
      );
      if (!checkTransferCol || checkTransferCol.length === 0) {
        await this.$executeRawUnsafe(
          `ALTER TABLE \`AssetDocument\` ADD COLUMN \`transferId\` VARCHAR(191) NULL`,
        );
        await this.$executeRawUnsafe(
          `CREATE INDEX \`AssetDocument_transferId_idx\` ON \`AssetDocument\`(\`transferId\`)`,
        );
        this.logger.log('Auto-migrated AssetDocument.transferId column.');
      }

      const checkAssignCol: any[] = await this.$queryRawUnsafe(
        `SHOW COLUMNS FROM \`AssetDocument\` LIKE 'assignmentId'`,
      );
      if (!checkAssignCol || checkAssignCol.length === 0) {
        await this.$executeRawUnsafe(
          `ALTER TABLE \`AssetDocument\` ADD COLUMN \`assignmentId\` VARCHAR(191) NULL`,
        );
        await this.$executeRawUnsafe(
          `CREATE INDEX \`AssetDocument_assignmentId_idx\` ON \`AssetDocument\`(\`assignmentId\`)`,
        );
        this.logger.log('Auto-migrated AssetDocument.assignmentId column.');
      }
    } catch {
      // Ignore if table not yet initialized or non-MySQL dialect
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
