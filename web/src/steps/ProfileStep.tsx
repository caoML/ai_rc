import { Button, Card, Col, Descriptions, Form, Input, Row, Select, Typography } from "antd";
import { useState } from "react";
import { api } from "../api/client";
import type { Meta, ProfileInput, Session } from "../api/types";

const { Title, Paragraph } = Typography;

interface Props {
  meta: Meta;
  session: Session | null;
  onCreated: (session: Session) => void;
  onNext: () => void;
}

export function ProfileStep({ meta, session, onCreated, onNext }: Props) {
  const [submitting, setSubmitting] = useState(false);

  if (session) {
    return (
      <Card>
        <Title level={4} style={{ marginTop: 0 }}>基础信息</Title>
        <Paragraph type="secondary">评估已创建，如需修改请点击右上角「新建评估」。</Paragraph>
        <Descriptions column={2} items={[
          { key: "school", label: "学校", children: session.school },
          { key: "major", label: "专业", children: session.major },
          { key: "grade", label: "年级", children: session.grade },
          { key: "job", label: "目标方向", children: session.job.name },
        ]} />
        <div style={{ marginTop: 22, textAlign: "right" }}>
          <Button type="primary" onClick={onNext}>下一步：上传材料 →</Button>
        </div>
      </Card>
    );
  }

  const submit = async (values: ProfileInput) => {
    setSubmitting(true);
    try {
      const created = await api<Session>("/api/sessions", { method: "POST", body: values });
      onCreated(created);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card>
      <Title level={4} style={{ marginTop: 0 }}>先认识一下你</Title>
      <Paragraph type="secondary">这些信息用于匹配目标方向的能力要求，整个评估大约 10 分钟。</Paragraph>
      <Form<ProfileInput>
        layout="vertical"
        requiredMark={false}
        initialValues={{ grade: meta.grades[0], target_job_id: meta.jobs[0]?.id }}
        onFinish={submit}
      >
        <Row gutter={20}>
          <Col xs={24} sm={12}>
            <Form.Item name="school" label="学校" rules={[{ required: true, message: "请填写学校" }]}>
              <Input placeholder="如：华中科技大学" />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item name="major" label="专业" rules={[{ required: true, message: "请填写专业" }]}>
              <Input placeholder="如：计算机科学与技术" />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item name="grade" label="年级" rules={[{ required: true }]}>
              <Select options={meta.grades.map((g) => ({ value: g, label: g }))} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item name="target_job_id" label="目标方向" rules={[{ required: true }]}>
              <Select
                options={meta.jobs.map((j) => ({
                  value: j.id,
                  label: `${j.name} · ${j.description}`,
                }))}
              />
            </Form.Item>
          </Col>
        </Row>
        <div style={{ textAlign: "right" }}>
          <Button type="primary" htmlType="submit" loading={submitting}>开始评估 →</Button>
        </div>
      </Form>
    </Card>
  );
}
