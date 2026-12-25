import { Module } from '@nestjs/common';
import { AiOpsController } from './ai-ops.controller';

@Module({
  controllers: [AiOpsController],
})
export class AiOpsModule {}
